# Ficha de medição

A ficha de medição guarda, por cômodo, as medidas tiradas na obra: paredes, alturas, vãos, pontos (água, esgoto, tomada), obstáculos, fotos e notas. Com as medidas, o sistema faz as contas que pegam erro de trena antes do corte: o esquadro do cômodo, o vão mínimo, o pé-direito mínimo e a soma dos trechos de cada parede.

**Estado atual:** o servidor já guarda a ficha (`coleção medicoes`), confere cada gravação e protege as fotos. As regras e as contas estão em `servidor/medicao.js`, testadas em `tools/teste-medicao.js`; o servidor, em `tools/teste-medicao-servidor.js`. **A tela de medir existe** (no sistema do escritório, também no celular, botão Medição no cartão do projeto): a pessoa cria o cômodo (nome, acabamento, quatro paredes ou outra forma), mede as paredes A a H, as diagonais, as alturas do piso ao teto (até 3), os vãos (porta, janela ou vão livre), os pontos (água, esgoto, tomada) e os obstáculos, escreve anotações e tira fotos com legenda (até 40 por cômodo). Cada valor é gravado ao sair do campo; sem internet, fica na fila do aparelho. Na tela também estão a conferência (com quem e quando), a escolha entre dois valores, excluir e restaurar cômodo, a ficha completa, a impressão, a tolerância em Configurações e, nos cômodos excluídos, apagar de vez. As seções abaixo dizem como cada uma funciona.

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
- **Apagar de vez um cômodo** (`/api/medicao/apagar`): o documento sai e as fotos dele (inclusive as de itens apagados) vão para a lixeira, se nenhum projeto nem outro cômodo as usa. A lixeira guarda 30 dias. Na tela, quem faz isso é o botão **Apagar de vez**, descrito na seção própria, mais abaixo.
- **Excluir o projeto:** os cômodos dele (inclusive os excluídos) saem no mesmo lote do projeto, e as fotos deles seguem a mesma regra de lixeira.
- A cópia no backup externo não some com a lixeira: ver a seção 4.10 do plano (LGPD).

## Medidas e unidade

- Todas as medidas são em **milímetros inteiros** (1 a 100000). Zero só nos campos em que faz sentido (distância até a parede, peitoril, ralo no piso).
- Texto, decimal, negativo ou valor fora desses limites é recusado com erro 422 dizendo o campo.
- Tipos de ponto (`servidor/medicao.js`, `ENUM_TIPO.ponto`, com a mesma lista e as siglas espelhadas na tela): água fria, água quente, **registro de água** (RA), esgoto, tomada, interruptor, gás, **registro de gás** (RG), ar-condicionado, luz e outro. Os dois registros nunca saem do servidor, mesmo que a tela seja desfeita: sem eles, a gravação é recusada (422 `tipo`) e a medida vai para "Não aceitos". Para desfazer, reverta só a tela.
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

Na tela, a seção **Medição conferida** da ficha do cômodo mostra quem conferiu e quando, ou a última vez que a conferência foi desfeita ou voltou, e tem o histórico. **Marcar como conferida** abre a janela: é preciso escrever uma ressalva, com pelo menos 10 letras, para cada aviso que pede ressalva. Conferir precisa de internet, de nenhuma medida do cômodo por salvar e de a ficha já ter subido. O selo mostra o estado: verde para conferida, amarelo para conferida com ressalva. **Desfazer a conferência** pede o motivo, que fica no histórico.

Se a ficha mudar com a janela aberta, a janela lista o que mudou e pede **Vi a mudança** antes de deixar conferir. O texto já escrito fica. Se a resposta do servidor se perdeu no caminho, tentar de novo não conferir duas vezes: a chave da operação é a mesma e o servidor devolve a resposta guardada.

## Dois celulares sem rede

Dois aparelhos podem medir o mesmo item sem rede. Cada gravação leva a revisão que a tela viu e um número do aparelho. O conflito é **por campo**: cada campo guarda quem gravou o valor atual dele (aparelho, quem, quando). Se uma gravação atrasada, de outro aparelho, muda um campo que já tinha valor, o valor novo vale e o anterior vai para a lista `antes` do item, com o nome do campo, o valor antigo, quem e quando o gravou. Cada campo guarda no máximo 5 valores anteriores, os mais recentes.

Preencher campo vazio não é conflito. Gravar o mesmo valor não muda nada. Duas gravações seguidas do mesmo aparelho, com a mesma revisão vista, também não são conflito. Uma linha de `antes` com o mesmo valor que o campo tem hoje também não é conflito: não aparece como conflito, mas continua guardada. A gravação nunca é recusada por conflito. Quando os celulares discordam, a tela mostra o valor que ficou e o dos outros, com quem gravou e quando (por exemplo: "1100 mm: Ana, 24/12/2026 às 10h05. 2100 mm: Beto, 24/12/2026 às 10h02."), e pergunta: **Manter** o que está, ou **Voltar para** o outro valor. Manter ou voltar tira da lista `antes` as linhas daquele campo. Se o valor que ficou foi digitado antes do outro, a tela avisa. Com três valores diferentes, há um botão **Voltar** para cada um. Quem só lê vê os valores e os nomes, sem botões.

Quando um apagar chega atrasado e o item tem medida que quem apagou não viu (um campo mudou por outro aparelho depois da revisão vista, ou há linha de `antes` mais nova que ela, que não seja de apagado), o item continua vivo e o apagar vai para `antes`. Se o apagar já está lá, não se põe outro. Apagar com a revisão atual apaga de verdade. Quando uma medida atrasada chega em item que outro aparelho apagou, o item volta e o apagado vai para `antes`. Foto apagada não volta, nem quando chega legenda nova.

Trocar o tipo de um vão ou de um ponto que outro celular removeu, sem ter visto a remoção, também traz o item de volta: o tipo novo fica, a altura e as outras medidas ficam, e a remoção vai para `antes`. Na tela, o item removido aparece com **Manter** e **Remover**; em foto, só **Manter** (a foto sai pelo Remover do cartão).

Conflito de parede no croqui (medidas no desenho do Axiordos), e de diagonal no croqui ou em cômodo que não tem quatro paredes, não entra nas contas nem na ficha, porque a ficha não tem como mostrar a medida para conferir. Se o cômodo voltar a ter as paredes na ficha, o conflito volta a contar.

**Cômodo excluído.** Quem exclui manda, junto com o pedido, `vistos` (a revisão que viu de cada item) e o seu aparelho. Esses dois dados não são gravados. Se algum item vivo tem medida que essa pessoa não viu, o cômodo sai excluído com `chegouDepois` verdadeiro, para o conferente saber que há medida de outro aparelho que quem excluiu não viu. Sem `vistos`, conta cada item que outro aparelho gravou; sem aparelho válido, conta todo item gravado. Medida que chega depois de excluído também põe a marca.

Na tela, **Excluir cômodo** fica na janela Editar cômodo, com dois toques: o botão pede a confirmação de novo por 4 segundos. Não exclui com medida do cômodo por salvar nem com foto ainda subindo. Funciona sem internet: vai pela fila. Os cômodos excluídos aparecem na lista, em **Cômodos excluídos (n)**, com quem excluiu e quando. Se chegaram medidas depois de excluído, a lista avisa "Chegaram medidas depois de excluído. Confira antes de deixar de fora." e o bloco abre sozinho. **Restaurar** devolve o cômodo com todas as medidas, e a conferência que ele tinha continua. Não restaura se o projeto já tem 20 cômodos vivos.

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
- **Duas abas (S2):** cada aba grava a sua fila na chave `fila:<aba>` do disco (com `modo`, `geracao`, `queue`, `recusados`, `rever`, `relerTudo` e `docs`); `estado` guarda só a cópia e o número do aparelho. Uma fila só muda de dono quando a aba dona morreu, o que se prova pela trava `kl-aba:<aba>` do navegador (`navigator.locks`): a trava some quando a aba fecha. A aba viva adota a fila órfã do mesmo modo (`campo` ou `tela`), na partida ou no tick (no máximo a cada 30 s): junta os itens na memória, grava a própria `fila:` e apaga a da outra numa só transação; por isso uma transação que falha não perde nem duplica nada. Duas abas do mesmo aparelho usam números de aparelho diferentes, para o servidor enxergar o conflito.
- **Limite (S2):** antes de voltar a uma versão do programa anterior a esta, esvazie as filas: a versão antiga não lê `fila:*`. Sem trava **e** sem canal (navegador antigo), só a hora diz se a aba vive: a fila com itens é regravada a cada 20 s (`vivo`), a aba que fecha grava `vivo: 0`, e outra só adota depois de 2 minutos sem gravação. Aba que caiu sem fechar espera esse tempo.
- **Ordem ao juntar (S2):** cada item leva `em` (hora em que entrou na fila); ao adotar, as filas se intercalam por `em`, para valer a alteração feita por último. `em` não vai ao servidor. Aparelho sem espaço: a adoção que não consegue gravar é tentada de novo na volta seguinte; da segunda falha seguida em diante os itens adotados sobem assim mesmo, e a chave evita a repetição (72 h). Trava que não responde em 2 s conta como não obtida.
- **Limite (S2):** sem `navigator.locks` (página em http), a aba viva é a que responde ao canal `klistocch-abas`; aba parada pelo navegador pode ter a fila adotada, o que só repete o envio com a mesma chave (72 h em `/api/op`).

## Conferência na tela e a cópia das contas

A ficha mostra as contas que o servidor faz: vão mínimo por parede, altura mínima, esquadro pelas diagonais, fresta de canto e os avisos de trecho, de diagonal e de conflito. Quem conta é o servidor. A tela guarda uma cópia do trecho de `servidor/medicao.js` entre `@@MEDICAO-INICIO@@` e `@@MEDICAO-FIM@@`, dentro de `medContas` em `web/partes/medicao-contas.js`, byte a byte. A cópia nasce no servidor: quando mudar lá, copie para cá. `tools/teste-medicao.js` compara as duas (C1: o trecho é igual; C2: as duas dão o mesmo resultado em vários cômodos de exemplo).

- O botão do topo, "N avisos de conferência", conta só diagonal que não fecha e trechos que não somam. Conflito entre dois celulares e o acabamento de paredes e piso são texto comum e não contam.
- Com medidas de parede ou diagonal por salvar, a escolha "Onde estão as medidas das paredes?" fica travada até a pessoa resolver.
- O esquema (A em cima, B à direita, C embaixo, D à esquerda, cantos 1 a 4, diagonais tracejadas) aparece só em cômodo de quatro paredes, inclusive no croqui.
- No croqui (medidas no desenho do Axiordos) os campos de parede e de diagonal saem da ficha, mas as medidas já digitadas ficam guardadas e voltam se a pessoa trocar de novo.
- Quando a diagonal não fecha, a tela não mostra o desvio de esquadro nem a fresta.
- A tolerância (`config/geral.medicaoTolerancia`, padrão 5 mm, de 1 a 30) muda em **Configurações**, no bloco **Medição da obra**, no campo **Tolerância das contas (mm)**. O campo só aceita número inteiro de 1 a 30; outro valor não é gravado e a tela avisa. Quem muda os módulos em Configurações também muda a tolerância: não cria permissão nova. Mudar a tolerância não desfaz ficha já conferida, e a ficha conferida com 10 continua conferida quando a tolerância volta a 5. Esse bloco não aparece no celular da obra.

## Paredes de frente

- A ficha mostra cada parede de frente, com portas, janelas, vãos livres, pontos e vigas no lugar medido. O desenho sai dos campos que já existem: nada novo é gravado.
- Esquerda e direita são de quem olha a parede de dentro do cômodo. O esquema pequeno ao lado mostra qual parede é.
- Tracejado é medida que falta.
- "Passa da parede?" é só visual: não entra na conferência.
- No croqui, o desenho não usa a medida de parede guardada: valem a distância do canto esquerdo e a altura digitadas.
- Toque num item para abrir o cartão dele embaixo do desenho. Há um cartão só por item: na lista, ele vira uma frase.
- Quem grava toca num lugar vazio da parede para marcar um ponto: escolhe o tipo e digita as medidas no cartão. O toque nunca vira medida: `dist` e `altura` nunca saem dele. Ponto recusado pelo servidor avisa, fecha o cartão e fica na lista da ficha sem parede, como a linha do "+ Ponto", para digitar de novo ou remover.
- O ponto nasce com tipo e parede numa gravação só. Se o toque pega mais de um item, abre uma lista curta.
- A marca do toque é só da tela: some ao trocar de aba ou ao fechar. "Quanto sobra até o canto direito" é só leitura.
- A tira "Sem medida" abre o cartão do item; com 200 itens no cômodo, o toque só avisa. Toque que começa até 400 ms depois de a escolha ou o cartão abrir não vale (é o segundo toque de um toque duplo). Isso vale também para os botões da tubulação (Cima, Baixo, Esquerda e Direita).
- A conta fica em `medContas.frente` (`web/partes/medicao-contas.js`, cópia do trecho de `servidor/medicao.js`). Os testes são `tools/teste-medicao.js` (FR1 a FR16) e `tools/teste-medicao-elevacao-tela.js`.
- **Ficha completa e impressão (F7):** a ficha completa e a impressão mostram, para cada parede com vão, ponto ou obstáculo, o desenho de frente, com portas, janelas, pontos, obstáculos e a faixa da tubulação. Os desenhos saem antes da primeira tabela e não respondem ao toque. A tabela de Pontos ganhou a coluna Tubulação, com o caminho por extenso ("Sobe 500, vai 800 para a direita, sobe até o teto. Curvas: a 1600 do piso e a 1400 do canto esquerdo."). Na impressão, o desenho sai em preto e branco, com até 120 mm de largura, e não é partido entre páginas. A faixa de 10 unidades do desenho (de 360) vira 3,3 mm no papel.

## Tubulação (`cano`)

- O ponto guarda por onde a tubulação passa, em um campo só, `cano`, de texto. Cada caminho sai do centro do ponto por um lado (cima, baixo, esquerda ou direita) e é uma fila de trechos retos; a curva só vira de lado.
- **Painel (F5):** no cartão do ponto com parede, "A tubulação passa por:" com quatro botões, Cima, Baixo, Esquerda e Direita. Um toque liga o lado e grava o caminho reto (`cima`); tocar de novo desliga e tira o caminho. As linhas escritas (`Cima: sobe até o teto`) aparecem embaixo dos botões. Sem parede, o painel só mostra o texto; quem só lê não vê botão.
  - O texto novo sai do valor que o painel mostra, nunca de outro mais novo guardado no aparelho. Cada toque grava o `cano` inteiro, com `revVista` igual à revisão que o painel mostrava. Se outro celular mudou o `cano` antes, a gravação cai no conflito.
  - O painel se redesenha sozinho quando o `cano` muda; quem estava com o foco num botão volta a ele (menos quando a ficha estava conferida: o selo muda e a ficha inteira é refeita).
- **Faixa (F5):** o desenho da parede mostra uma faixa tracejada por caminho, do ponto até a borda, dobrando nas curvas. Trecho com medida que falta sai como "curva: medida?" e trecho que passa da parede como "passa da parede?"; os trechos depois deles não são desenhados. Ponto fora da parede não tem faixa. A legenda diz: "Faixa tracejada: caminho provável da tubulação, como foi informado. Não fure sem conferir. **Sem faixa não quer dizer que está livre.**"
- **Conflito numerado (F5):** com dois ou três valores diferentes, a frase traz "Opção 1 (a que ficou)", "Opção 2" e, se houver, "Opção 3", cada uma com o caminho inteiro por extenso. Os botões são "Manter a opção 1" e "Voltar para a opção N", um para cada outro valor, inclusive o vazio ("não informado"). Dois caminhos do mesmo valor são escritos separados por ponto e vírgula.
- Se um celular apaga a tubulação e outro, sem ter visto, grava um caminho, vale o caminho, sem conflito: preencher campo vazio não é conflito, como nas medidas.
- Forma gravada: caminhos unidos por `+`, trechos por `>`; trecho com medida é `lado:mm`; medida que falta é `lado:?`; o último trecho é só o lado.
  - `cima:500>direita:800>cima`: sobe 500 mm, vai 800 mm para a direita e sobe até o teto.
  - `cima+baixo`: sobe até o teto e desce até o piso, em dois caminhos (registro em coluna).
- Limites: 4 caminhos por ponto (um por lado), 4 curvas por caminho (5 trechos), 300 caracteres no máximo (o maior texto válido tem 259), medida de 1 a 100000 mm, sem zero na frente.
- Arrumação: o servidor tira os espaços das pontas, tira o caminho repetido igual e põe os caminhos na ordem cima, baixo, esquerda, direita. Vazio ou nulo tira o campo ("não informado").
- **Curva (F6):** a ordem é lado, depois número. Toca em **Faz curva**; a linha mostra "vira para" com só os dois lados possíveis; toca no lado e o cano é gravado com o trecho novo sem medida (`cima:?>direita`); depois o número, gravado ao sair do campo, ou com Enter. Cada trecho que termina numa curva tem campo próprio e rascunho próprio (`item.cano-lado-i`). O campo de trecho não usa `data-campo`, `data-item` nem `data-tipo`: as rotinas comuns gravariam o número no lugar do texto inteiro. O painel espera enquanto há campo de trecho em foco ou rascunho do ponto; a ação feita no próprio painel é a exceção. Número que não serve (0, 100001, letra) não grava: fica como rascunho com a mensagem e segura a saída da ficha. "Tirar curva" tira o último trecho, e o que passa a ser o último perde a medida; desligar um lado com curva pergunta antes. Limite de 4 curvas por caminho. O painel com rascunho segura o valor e a revisão que mostrava, mesmo se a ficha for refeita: o que o colega gravou aparece só quando o rascunho some.
- **Exceção ao 422, de propósito:** um `cano` inválido é ignorado inteiro, como se não tivesse vindo, e o resto da gravação (distância, altura) grava normalmente. Ele também sai da lista `resolvido`. Assim, um defeito nesse campo não leva a distância e a altura do ponto para "Não aceitos".
- **Conflito entre celulares:** o campo inteiro conflita, sem juntar caminhos. Conflito aberto no `cano` pede ressalva na conferência, como medida, parede, tipo e remoção.
- **Medida que falta (`?`):** o trecho vai até a borda e a curva fica marcada como "medida que falta". Os trechos depois dela não têm lugar na conta.
- Mudar o `cano` (lado, curva ou medida) volta a ficha conferida para não conferida. Gravar o mesmo valor não volta.
- Depois de publicado, o campo não sai mais do servidor. Um servidor antigo, que não conhece `cano`, ignora o campo e o apaga na próxima gravação do ponto (o programa antigo apaga o que não conhece). Por isso a forma só pode crescer: o que é aceito hoje continua aceito.
- A conta está em `servidor/medicao.js` (`leCano`, `canoPorExtenso`, `tubulacaoDoPonto`) e a cópia na tela. Testes: `tools/teste-medicao.js` (CN1 a CN29) e `tools/teste-medicao-servidor.js` (gravação pelo HTTP).

## A ficha completa e a impressão

A **ficha completa** mostra o projeto inteiro de uma vez, só para leitura, para o projetista ver ao lado do desenho do Axiordos. Abre pelo botão **Ver ficha completa**, na lista de cômodos da medição, ou pelo **Abrir ficha** do quadro da medição, que fica em **Arquivos do projeto**. A janela se chama "Ficha de medição" e traz o projeto e o cliente.

Por cômodo, a ficha mostra, nesta ordem:

- o nome, o selo e as ressalvas;
- o esquema (A em cima, B à direita, C embaixo, D à esquerda), só em cômodo de quatro paredes;
- as paredes de frente, uma por parede que tem vão, ponto ou obstáculo, com as mesmas siglas e números da tabela (AF1, J1, OB1); a parede com ponto e sem faixa traz o aviso "Sem faixa não quer dizer que está livre.";
- a tabela das paredes: A a 1 m do piso, junto ao piso, junto ao teto e vão mínimo (o menor dos três, em negrito). No croqui, no lugar da tabela aparece "As medidas das paredes deste cômodo estão no desenho do Axiordos.";
- as diagonais e o esquadro, só em cômodo de quatro paredes;
- as alturas do piso ao teto, com a altura mínima em negrito quando há mais de uma;
- portas e janelas, pontos (com a coluna Tubulação), vigas, pilares e outros;
- as anotações, os avisos de conferência e as fotos com legenda.

Campo vazio aparece como "—"; zero aparece como "0". Seção sem item não aparece. Os nomes dos itens são os mesmos dos cartões (Janela 1, Janela 2, Porta 1, e assim por diante). Esquerda e direita são de quem olha a parede de dentro do cômodo. O botão **Abrir cômodo** leva para a edição, para corrigir ou conferir.

A ficha se atualiza sozinha quando outro celular muda uma medida, sem perder a rolagem. Se o projeto for excluído com a janela aberta, a janela fecha com o aviso "Este projeto foi excluído."

**Imprimir** fica na janela da ficha. A impressão usa a mesma folha da lista de compras, e não existe um segundo jeito de imprimir. No alto da folha: o nome da empresa (se houver), "Ficha de medição", o projeto, o cliente e a data da impressão. Cada cômodo começa em página nova, menos o primeiro, com o selo escrito. As fotos saem três por linha, sem partir entre as páginas.

Antes de imprimir, a tela espera as fotos carregarem. O botão mostra, por exemplo, "Preparando 12 de 40 fotos…" e desiste 15 segundos depois da última foto que terminou. Foto que não abre sai como "Foto não abriu.", com a legenda, e depois da impressão a tela diz quantas fotos saíram assim. **Imprimir sem fotos** imprime sem esperar. Se a janela for fechada durante a espera, nada é impresso.

No quadro do Axiordos, em **Arquivos do projeto**, a linha "Medição: 2 cômodos, 1 não conferido" resume a medição do projeto, com o botão **Abrir ficha**. No cartão do projeto, o botão **Medição** mostra um selo: "1 não conferido", "com ressalva" ou "conferida". Sem nenhum cômodo, nada disso aparece.

## Apagar de vez um cômodo excluído

O botão **Apagar de vez** aparece só em **Cômodos excluídos**. Não aparece em cômodo ativo nem na ficha aberta.

- Na nuvem, o botão só aparece para o administrador. Na instalação local, aparece para quem pode mexer na medição, mas o servidor só aceita o pedido de quem está no computador do servidor: outro computador recebe 403, e a tela mostra a mensagem que o servidor mandou.
- Sem internet, ou com medida do cômodo por salvar ou subindo, o botão fica desligado e diz o motivo.
- Ao tocar, abre a janela "Apagar de vez: (nome do cômodo)". O texto diz que as medidas não podem ser recuperadas, que as fotos ficam 30 dias na lixeira, que a cópia do backup externo não some e que medidas ainda guardadas em outro celular serão perdidas. Se chegaram medidas depois de excluído, a janela repete o aviso.
- O foco começa em **Cancelar**, e Enter não apaga. O botão de apagar leva o nome do cômodo e fica desligado enquanto o pedido vai.

Quando o pedido dá certo: o cômodo sai do sistema, com as medidas e os itens. As fotos vão para a lixeira (30 dias), se nenhum projeto nem outro cômodo as usa. Depois disso, as medidas não voltam.

Respostas: se o cômodo mudou desde que a janela abriu (409), a janela fecha e avisa; para apagar, abra de novo. Se a resposta se perdeu, tentar de novo com a mesma chave não apaga duas vezes: o servidor devolve a resposta guardada.

A rota de apagar (`/api/medicao/apagar`) escreve no registro técnico do servidor o id, quem apagou, quantas fotos havia e a hora; a tela não mostra esse registro.

## O que a ficha NÃO promete

- A prova não pega erro pequeno numa parede só. Se a parede errada tem um erro pequeno, a diagonal pode continuar fechando.
- A ficha não substitui conferir no local, principalmente com a obra em andamento: medida com azulejo ou gesso ainda não colocado serve para orçar, não para cortar.
- Cômodo que não tem quatro paredes (forma "outra" ou croqui) não tem conta de esquadro: o sistema não calcula esquadro para ele e, por enquanto, não mostra aviso sobre isso. Esse cômodo não tem prova.
- A folga para cada parede ou vão é da marcenaria, não do sistema.

## Avisos fora da ficha

Duas telas avisam sobre a medição e a agenda tem um botão para abri-la. Nada é bloqueado. Com a janela aberta, o aviso se atualiza quando a medição muda. Sem internet, vale a última lista que o aparelho recebeu.

- **Antes de iniciar a produção** (a caixa do projeto ao mudar para produção): uma linha diz se algum cômodo ainda não teve a medição conferida ou se tem ressalva, e a ressalva aparece escrita (cômodo e texto; no máximo três, texto cortado em 120 caracteres). Enquanto a lista de medições não chegou do servidor, a linha não aparece, porque isso não quer dizer que não há medição.
- **Pedido de aprovação do cliente**: o mesmo aviso, em faixa amarela, acima de "Fechar o pedido". O botão continua ligado.
- **Agenda**: o compromisso ligado a um projeto (que não esteja desmarcado) tem o botão "Abrir a medição", que abre a ficha desse projeto. Com o formulário alterado, a tela pergunta antes.

## Como validar a tela

Mexeu na tela da medição, rode os testes de tela que tratam dela. Sem Playwright, o teste escreve NÃO EXECUTADO e sai com 0: isso não é aprovação, leia a saída. Os testes do M5 são `tools/teste-medicao-conferir-tela.js` (conferir, desfazer, excluir e restaurar), `tools/teste-medicao-projetista-tela.js` (ficha completa, impressão e tolerância) e `tools/teste-medicao-contas-tela.js` (dois valores e as contas). As contas do servidor e a cópia delas na tela são conferidas por `tools/teste-medicao.js`. Se a tela mudou sem o servidor mudar, rode também `tools/teste-medicao-tela.js`. Os avisos fora da ficha (a caixa de produção, o pedido de aprovação e o botão da agenda) são conferidos por `tools/teste-medicao-avisos-tela.js`. Mexeu na fila ou em `web/shim.js`: rode também `tools/teste-duas-abas-tela.js` (duas abas de verdade; cerca de 2 minutos).
