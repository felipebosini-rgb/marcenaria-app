# Ficha de medição

A ficha de medição guarda, por cômodo, as medidas tiradas na obra: paredes, alturas, vãos, pontos (água, esgoto, tomada), obstáculos, fotos e notas. Com as medidas, o sistema faz as contas que pegam erro de trena antes do corte: o esquadro do cômodo, o vão mínimo, o pé-direito mínimo e a soma dos trechos de cada parede.

**Estado atual:** por enquanto existem só as regras e as contas, testadas em `tools/teste-medicao.js`. Nada no programa usa o módulo `servidor/medicao.js` ainda: não há rota, tela nem gravação real.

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

Preencher campo vazio não é conflito. Gravar o mesmo valor não muda nada. Duas gravações seguidas do mesmo aparelho, com a mesma revisão vista, também não são conflito. Uma linha de `antes` com o mesmo valor que o campo tem hoje também não é conflito: não aparece como conflito, mas continua guardada. A gravação nunca é recusada por conflito: a tela mostra os dois valores, com quem e quando de cada um, para a pessoa escolher, e a escolha tira a linha de `antes`.

Quando um apagar chega atrasado e o item tem medida que quem apagou não viu (um campo mudou por outro aparelho depois da revisão vista, ou há linha de `antes` mais nova que ela, que não seja de apagado), o item continua vivo e o apagar vai para `antes`. Se o apagar já está lá, não se põe outro. Apagar com a revisão atual apaga de verdade. Quando uma medida atrasada chega em item que outro aparelho apagou, o item volta e o apagado vai para `antes`. Foto apagada não volta, nem quando chega legenda nova.

**Cômodo excluído.** Quem exclui manda, junto com o pedido, `vistos` (a revisão que viu de cada item) e o seu aparelho. Esses dois dados não são gravados. Se algum item vivo tem medida que essa pessoa não viu, o cômodo sai excluído com `chegouDepois` verdadeiro, para o conferente saber que há medida de outro aparelho que quem excluiu não viu. Sem `vistos`, conta cada item que outro aparelho gravou; sem aparelho válido, conta todo item gravado. Medida que chega depois de excluído também põe a marca.

## Limites

- A tela para em **200 itens** e **40 fotos** por cômodo, e mostra um aviso.
- O servidor só recusa quando entra item novo (o total de itens cresce) e a ficha passa do dobro: mais de 400 itens não apagados, mais de 80 fotos não apagadas ou mais de 1000 itens contando os apagados. Para os 400 itens e as 80 fotos, a recusa só vale quando o item novo entra vivo (no caso da foto, quando é foto viva): um item novo que já nasce apagado é aceito mesmo com 400 vivos, e uma parede nova é aceita numa ficha que já tem 81 fotos. Medir de novo um item apagado não é recusado por isso, mesmo com 400 itens vivos.
- Um projeto aceita até 40 cômodos; acima disso, a criação é recusada.
- Gravação que só edita item existente nunca é recusada por limite.

## O que a ficha NÃO promete

- A prova não pega erro pequeno numa parede só. Se a parede errada tem um erro pequeno, a diagonal pode continuar fechando.
- A ficha não substitui conferir no local, principalmente com a obra em andamento: medida com azulejo ou gesso ainda não colocado serve para orçar, não para cortar.
- Cômodo que não tem quatro paredes (forma "outra" ou croqui) não tem conta de esquadro: o sistema não calcula esquadro para ele e, por enquanto, não mostra aviso sobre isso. Esse cômodo não tem prova.
- A folga para cada parede ou vão é da marcenaria, não do sistema.
