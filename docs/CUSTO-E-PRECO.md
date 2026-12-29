# Custo do móvel e preço sugerido

Tela: botão **Custo** no cartão do projeto (permissão `proj.custo`). Cálculo em `web/partes/custo-contas.js`, no trecho entre
`/*@@CUSTO-INICIO@@` e `/*@@CUSTO-FIM@@*/` (testado fora do navegador por `tools/teste-custo.js`); parâmetros da
empresa em `servidor/financeiro.js` (`precificacao`), gravados em `cfg.fiscal.precificacao` por `emissor.salvar`.

## Custo
- **Materiais**: lista de corte do OpenCutList (CSV): chapa por m² ou chapa inteira com a perda do corte, fita com a
  folga, ferragem por unidade. O preço vem da foto salva em cada item (ver "Preços salvos"); a matéria-prima nova no custo
  usa o preço das notas de compra de hoje. Itens à mão (frete, instalação, outros).
- **Mão de obra**: (horas de produção + horas de montagem) × valor da hora. O valor da hora é o do projeto ou, em branco,
  o padrão da empresa (botão "Usar este como padrão", só para quem tem `fin.config`). Ao salvar, o projeto guarda o valor
  usado: mudar o padrão depois não mexe nos projetos já salvos. Com horas e sem valor da hora (nem o padrão carregado),
  o custo não é salvo.
- Projeto antigo (sem horas) abre com o mesmo custo de antes.

## Preços salvos
- **O que é guardado**: em cada item com matéria-prima, `precoSalvo` (matéria-prima, nome, preço, unidade, tamanho da
  chapa e a data `em`). No custo, `precosEm` é a data mais antiga entre os itens (sem nenhum, a data de hoje). Preço
  em reais, como os demais valores do projeto.
- **Regra única**: dentro de um custo, cada matéria-prima tem um preço só. A que entra pela primeira vez usa o de hoje;
  as outras usam a foto salva. Trocar um item para outra matéria-prima e voltar devolve o salvo; reimportar o CSV
  mantém os preços salvos.
- **Abrir e salvar não muda o valor**: quando o cadastro mudou (preço, unidade ou tamanho da chapa), a tela mostra um
  aviso com o que mudou e os dois totais. Só "Atualizar preços" leva o preço de hoje; "Manter" esconde o aviso. Salvar
  sem atualizar grava o custo como estava. "Atualizar preços" renova a data da foto de toda matéria-prima que tem
  preço hoje; excluída e sem preço mantêm a foto e a data antiga.
- **Excluída e sem preço hoje**: o item mantém a foto salva e aparece marcado ("matéria-prima excluída", "sem preço
  hoje"). Atualizar preços não apaga esses preços nem renova a data deles.
- **Projeto antigo** (salvo antes da foto, sem `precosEm`): a tela mostra o total salvo e o total com os preços de hoje.
  Salvar troca o total salvo pelo de hoje e pede confirmação; recusar não grava nada. Matéria-prima excluída ou sem
  preço entra como R$ 0,00 no total de hoje; a tela e a confirmação dizem quantas.
- **Versão anterior da tela**: não conhece `precoSalvo` nem `precosEm`. Ao abrir e salvar um custo novo, ela regrava
  o custo com os preços de hoje, como antes deste recurso. Reverter o PR basta.

## Preço sugerido ("preço por dentro")
Com o módulo fiscal ligado e a alíquota do Simples conhecida:

    preço = custo ÷ (1 − (DAS + despesas fixas + RT + comissão + frete + margem))

Cada porcentagem sai do **preço de venda**: o DAS calculado bate com o imposto que será pago sobre a nota, e a RT e a
comissão batem com o que será pago a quem indicou ou vendeu. Até 2026-11 a conta era a da planilha do SGPC
(`formarPreco`: custo ÷ (1 − DAS) ÷ (1 − margem − comissão − frete)), que calculava o DAS sobre um valor menor que o preço.

- **DAS**: alíquota efetiva do Simples do mês (Anexo II pela receita dos últimos 12 meses; outros anexos com a alíquota
  informada). Acima do sublimite, o ICMS sai da conta (é pago à parte).
- **Despesas fixas**: em branco, é automático: média das contas a pagar do tipo "Despesa fixa" dos 3 meses antes do atual
  (só os meses que têm alguma) ÷ faturamento médio dos 12 meses antes (só os meses com faturamento). Ou a porcentagem
  informada (0% a 60%). Quem só tem `proj.custo` (sem `fin.ver`) recebe só as porcentagens do preço (lista fechada em
  `server.js`, `PRECIF_CUSTO`): nada de faturamento, RBT12, valor do DAS nem despesas.
- **RT do arquiteto**: de cada projeto (0% a 50%); em branco, 0%.
- **Comissão, frete e margem**: da empresa (`fin.config` muda).
- **Mínimo para não ter prejuízo**: a mesma conta sem a margem.
- Juntas, as porcentagens têm de ficar abaixo de 95%.

Sem o módulo fiscal, continua o multiplicador do custo.

## Composição ("para onde vai cada real")
Materiais, mão de obra, DAS, despesas fixas, RT, comissão, frete e lucro, em reais e em % do preço. Cada parte é a
porcentagem dela sobre o preço: o que o preço passa do custo é repartido entre as porcentagens (e a margem, que vira o
lucro) pelo maior resto, então cada parte fica a 1 centavo da conta exata, nenhuma é negativa e a soma fecha com o preço
centavo a centavo. Com margem 0, o lucro é 0 e o preço é o mínimo.

## Por ambiente
Quando o CSV do OpenCutList tem a coluna de etiqueta (Tags/Etiquetas/Camada/Ambiente/Módulo), cada material é repartido
entre os ambientes pela medida que vira a quantidade (área das chapas, metros de fita, peças de ferragem), com o rateio
em centavos pelo maior resto. "Geral" junta a mão de obra, os itens à mão e as peças sem etiqueta. O preço de cada
ambiente é o preço sugerido repartido pelo custo. **A coluna de etiqueta ainda não foi conferida num CSV real do
OpenCutList**: o leitor aceita os nomes acima e, com várias etiquetas na mesma peça, usa a primeira. "Cozinha" e
"cozinha" contam como o mesmo ambiente.

## Trocar o orçamento importado
- Importar um CSV do OpenCutList num projeto que já tem itens dele não troca o orçamento na hora. A tela mostra um painel
  no lugar da tabela, dos ambientes, do resultado e da composição: o arquivo atual e o novo, o custo antes e depois, a
  diferença por quantidade e por preço, e o que entrou, saiu ou mudou (de quantidade, ou só de valor). Itens à mão e
  mão de obra não mudam.
- **Trocar** aplica o arquivo novo (o custo só é gravado ao salvar). **Manter o atual** não muda nada. Com o painel
  aberto, não dá para salvar nem adicionar item: a tela avisa e leva até o painel. Outro CSV escolhido substitui o pendente.
- A matéria-prima escolhida na tela continua, mesmo que tenha saído do cadastro (a foto dela fica no custo). Um item sem
  matéria-prima continua com o preço digitado à mão. A matéria-prima que continua mantém o preço guardado (ver
  "Preços salvos"), e a conta por preço usa o preço de antes. A quantidade digitada à mão é descartada pela do arquivo,
  e o painel diz quantas.
- Projeto antigo (salvo antes de o custo guardar a foto dos preços): o painel mostra o custo na tela, com os preços de
  hoje, e o custo salvo. Não fala em preços guardados, porque não há.
- Projeto sem itens do CSV recebe o orçamento direto, sem painel.
- A conta fica em `oclItens`, `custoComItens`, `oclGrupos` e `custoComparaImporta`, no bloco testado por
  `tools/teste-custo.js`; o painel é testado no navegador por `tools/teste-custo-tela.js`.

## Custo previsto fechado

Só o servidor grava o custo previsto. A tela só chama a rota `/api/custo/fechar`.

### Na tela
- Faixa "Custo previsto", abaixo do quadro do custo: mostra o previsto fechado (data, quem fechou e total) ou "ainda não fechado".
- Com alterações não fechadas, a faixa mostra o rascunho e o previsto, e o botão vira "Fechar novo previsto".
- Botão "Fechar custo previsto": abre o painel com o total, o antes e o depois dos preços de hoje e o desenho junto. Com previsto anterior, pede o motivo.
- Histórico do previsto: um item por fechamento, só para leitura, com total, motivo, diferença para o anterior e a conta.
- Cartão do projeto: "Custo previsto R$ X"; com " · alterado" quando o custo salvo difere. Sem previsto: "Custo R$ X (não fechado)".
- Sem internet, o botão Fechar fica desligado com "Precisa de internet para fechar.".
- Trocar o orçamento importado não mexe no previsto fechado.

### Como fecha
- A rota é `POST /api/custo/fechar` (`servidor/server.js`). A conta fica em `servidor/custo-previsto.js`.
- Quem fecha precisa de `proj.custo`. Sem ele, a resposta é 403 `sem_permissao`.
- O servidor refaz a conta com o cadastro de agora e confere com os números que a pessoa viu. Se mudaram, responde 409 `numeros`.
- Se a versão do projeto mudou, responde 409 `versao`. Se o previsto atual mudou, responde 409 `previsto`. Nada é gravado nesses casos.
- Projeto que já tem previsto pede motivo. Sem motivo, responde 422 `motivo`. O motivo tem até 200 letras.
- Chave de operação já usada no mesmo projeto: devolve a resposta guardada, com o cabeçalho `X-Op-Repetida: 1`. Chave já usada em outro registro: 409 `chave_repetida`.
- A conta é feita em centavos inteiros e volta para reais ao gravar.

### O que é gravado
- Num lote só entram: o custo do projeto (`projetos.custo`), o documento novo em `custosPrevistos` e a marca `substituidoPor` no anterior. A chave de operação entra junto.
- O documento guarda número, quem fechou, data, motivo, o previsto que ele substitui, perda, folga, arquivo, o desenho da versão atual do Axiordos (ou nulo), itens, materiais, mão de obra, total, valor do projeto e a contagem do que está incompleto.
- Quem fechou é o nome do usuário na nuvem. No computador, é "Computador do sistema" ou "Outro computador".
- A resposta traz `ok`, `id`, `n`, `total` e `fechadoEm`. Quando o previsto existe, traz também `previsto`.

### Regras de entrada
- Número negativo é recusado antes de arredondar.
- Horas com valor da hora zero dão 422 `valor_hora`, como na tela. O zero do projeto não cai no padrão.
- Preço zero no cadastro é "sem preço": conta como zero e entra em `semPreco`.
- Nome longo não é recusado, é cortado.
  - Nome do ambiente: corta em 120 letras. Ambientes que ficam iguais depois do corte somam.
  - Mais de 200 ambientes continua recusado, pedindo correção no desenho e nova importação.
  - Nome do material no desenho e nome do arquivo: cortam em 200 letras.
- Descrição do item: corta em 300 letras no rascunho e em 120 na foto do previsto.
- Com matéria-prima, o `precoManual` da tela não entra no rascunho.
- Com preço de nota, a nota, a data e o fornecedor são os da última entrada do histórico da matéria-prima.
- Autor, data, número, total, materiais e `precoSalvo` que vierem da tela são ignorados. Campo que o servidor não conhece é descartado.

### Quem vê
- Quem não tem `proj.custo` recebe a coleção sem nenhum campo de dinheiro (`semDinheiro`, em `servidor/vista.js`).
- Essa versão traz só os itens de compra, com material, unidade, quantidade, base e fornecedor. Marca "sem preço" quando for o caso. Não traz preço, total, nota, motivo, valor do projeto, conta de mão de obra nem materiais.
- O celular da obra não recebe a coleção.
- `/api/op` recusa `custosPrevistos` com 403 `so_servidor`.
- `/api/import` recusa o arquivo com 400 `so_servidor` e não importa nada. Com `?ignorar=1`, importa o resto e diz o que ficou de fora.
- Excluir o projeto leva os previstos dele no mesmo lote.

### Desfazer
- Ao reverter esta entrega, manter a regra de `custosPrevistos` em `servidor/vista.js` e o módulo `servidor/custo-previsto.js`, porque coleção sem regra é entregue inteira a todos os perfis, com os preços.

## Aviso ao aprovar o orçamento

Quando alguém tira o projeto de "orçamento", a tela avisa o que falta no custo antes de começar a produção. Não bloqueia: quem quiser segue mesmo assim.

- Quem vê: só quem tem `proj.custo` e pode gravar. Sem essa permissão, a caixa não aparece e a aprovação segue como antes.
- Os avisos: sem custo lançado, sem custo previsto fechado (com custo lançado) ou custo mudado depois do último previsto. Com previsto igual ao custo salvo, nada aparece.
- Os dois caminhos: a janela "Orçamento aprovado" (botão Iniciar produção) mostra a caixa entre os campos e os botões. Na edição do projeto, ao escolher outra etapa que não seja Orçamento, a caixa aparece; voltar para Orçamento a esconde.
- Projeto novo ou já fora de orçamento não recebe o aviso.
- O botão "Abrir o Custo" pede confirmação se houver alteração não salva na janela; recusar mantém tudo como está.
- "Voltar etapa" não avisa: voltar de instalação não é aprovação.
- Teste: `tools/teste-aviso-producao-tela.js` (navegador, precisa de Playwright). Sem ele, escreve NÃO EXECUTADO e sai com 0, então leia a saída.

## Lista de compras

Lista do que comprar para um projeto, tirada do custo previsto fechado. Serve para imprimir, copiar e mandar no WhatsApp. Abre pelo botão "Lista de compras" no cartão do projeto e na faixa "Custo previsto" da tela Custo. Quem só lê o projeto também vê o botão.

### De onde sai
- A lista usa o previsto fechado atual, não o custo salvo. A conta roda na tela e não grava nada.
- Se o custo mudou depois do fechamento, a janela avisa. A lista não mostra essas mudanças.
- Se alguém fechar um previsto mais novo com a janela aberta, ela avisa e oferece "Atualizar lista". Até lá, a tabela, o texto e a folha continuam saindo todos do previsto antigo.
- Sem previsto fechado, a tela pede para fechar o custo antes.
- Aberta pela tela Custo com alterações não salvas, a tela pergunta antes, porque essas alterações se perdem. Sem alterações, não pergunta. Aberta pelo cartão, nunca pergunta.

### O que entra e o que fica fora
- Entram os itens marcados para compra no previsto. Item à mão ligado a matéria-prima também entra.
- Ficam fora os itens à mão marcados como não compra (como frete) e a mão de obra. O rodapé diz quantos são.

### Agrupamento
- Por fornecedor (padrão) ou por tipo.
- Por tipo, os grupos são "Chapas e madeiras", "Fitas de borda", "Ferragens" e "Outros", nessa ordem. Grupo vazio não aparece.
- Por fornecedor, nomes que mudam só em maiúsculas, acento ou espaço formam um grupo só, com a primeira grafia. Os grupos saem em ordem alfabética. "Sem fornecedor conhecido" vem depois deles.
- Itens sem matéria-prima ligada formam o grupo "Sem matéria-prima ligada", sempre por último.

### Soma da mesma matéria-prima
- Peças do desenho ligadas à mesma matéria-prima viram uma linha só, com quantidade e total somados. O nome é o da matéria-prima. A janela lista os outros nomes que essas peças têm no desenho.
- "Pode sobrar uma chapa" só aparece quando a unidade do cadastro é chapa inteira. Não aparece para chapa vendida por m².
- Sem matéria-prima, descrições iguais também viram uma linha só.

### Unidade a conferir e quantidade zero
- A quantidade sai da medida do desenho e da unidade do cadastro. Quando a unidade do cadastro não combina com a medida, a quantidade fica 0. Exemplo ilustrativo: fita de 120 metros ligada a um material cadastrado em "un" ou "cx", ou ferragem de 14 peças ligada a um material em "m".
- A linha não some. Ela mostra a medida do desenho no lugar da quantidade, com a marca "confira a unidade no cadastro". O rodapé conta quantos materiais estão assim.
- Se outra peça da mesma matéria-prima tem quantidade, a linha mostra a soma e a marca diz qual medida ficou de fora (por exemplo, "mais 120 metros de borda sem quantidade").
- Quantidade 0 digitada à mão, ou peça com medida toda zero, fica fora da lista.
- A quantidade aparece com até 3 casas decimais (0,125 kg).

### Sem matéria-prima e medida bruta
- Sem matéria-prima ligada, a linha mostra a medida que o desenho deu, sem a perda do corte. Exemplos de saída: "8,25 m² de peças" (chapa), "120 metros de borda" (fita), "12,5 metros, 1,2 m²" (madeira), "14 peças" (ferragem).
- Se a quantidade foi digitada à mão, vale essa quantidade. Unidade em branco usa a do tipo: chapa em m², madeira e fita em metro, ferragem em unidade. Quantidade zero fica fora.
- Com preço digitado à mão, a linha mostra só o total, sem "cada", porque a medida bruta não tem a perda do corte.
- O rodapé avisa quantos materiais do desenho estão sem matéria-prima ligada.

### Preços e quem vê
- Os preços vêm do previsto, em reais: o preço de cada matéria-prima, o total da linha, o total do grupo e o total geral.
- Quem tem `proj.custo` vê a caixa "Mostrar preços", desmarcada no começo. Com ela marcada, a janela, o texto e a folha mostram preço e total.
- Quem não tem `proj.custo` recebe o previsto sem dinheiro. Nem a janela, nem o texto, nem o link, nem a folha trazem preço ou "R$".
- Linha sem preço aparece como "sem preço", e o total fica marcado como incompleto. Preço zero no cadastro conta como sem preço.
- Linha com unidade a conferir também deixa o total incompleto, porque a quantidade que falta não entra na soma. Exemplo: "Total: R$ 456,80 (incompleto: 1 sem preço, 1 com unidade a conferir)". Sem quantidade nenhuma, o total da linha aparece como "—".
- Em telas até 560 px, preço e total ficam na mesma célula, um embaixo do outro.

### Texto e link do WhatsApp
- O texto é editável. O trecho pode ser "Tudo" ou um grupo. Começa com o nome do projeto e, se a empresa tem nome, com o nome da empresa. Não leva o nome do cliente.
- Se o texto foi editado à mão, a tela pergunta antes de refazê-lo (agrupamento, preços, trecho ou "Atualizar lista"). Recusar mantém o texto e a escolha anterior.
- O botão "Abrir no WhatsApp" monta o link com o texto da caixa, e o link muda a cada tecla. Abre em outra aba. Você escolhe o contato no WhatsApp.
- Limite: 4.000 caracteres depois de codificado para o link. Espaço, quebra de linha e acento ocupam mais de um caractere, então o limite em letras é menor. Acima do limite, o botão copia o texto e avisa para colar na conversa, sem abrir o link.
- O botão "Copiar" copia o texto da caixa, com ou sem limite.

### Imprimir
- O botão monta a folha fora da janela (empresa, projeto, cliente, data do previsto, um quadradinho por linha, preços só com a caixa marcada e as notas do rodapé) e chama a impressão do navegador. Na tela, a folha não aparece.
- A folha sai no primeiro toque, clique ou tecla depois do fim da impressão, ao fechar a janela ou antes de montar outra. Nunca há duas folhas.
- Por quê: o evento que avisa o fim da impressão (`afterprint`) pode disparar cedo, no iPad e no Android, antes de a caixa de impressão fechar. Se a folha sumisse nesse momento, a impressão poderia sair sem ela. Por isso a folha espera o próximo toque.
- Se a impressão não abrir, a folha sai na hora e aparece um aviso.
- A dica "cadastre como chapa" não sai no papel.

### Testes
- `tools/teste-lista-compras.js`: testa a conta sem navegador. Está no job `servidor` de `.github/workflows/testes.yml`.
- `tools/teste-lista-compras-tela.js`: testa a janela, o texto, o link, a impressão e a permissão no navegador. Precisa do Playwright. Sem ele, escreve NÃO EXECUTADO e sai com 0, então leia a saída. Não está no job.
- A conta fica entre `/*@@LISTA-INICIO@@*/` e `/*@@LISTA-FIM@@*/` em `web/partes/lista-compras.js`, para o teste extrair. Mudou esse bloco, rode o teste sem navegador.

### Limitações conhecidas
- Trocar o agrupamento, a caixa de preços ou o trecho refaz o texto, e o que foi editado à mão se perde (a tela pergunta antes).
- A correção da unidade, quando a quantidade deu 0, é feita no cadastro da matéria-prima, não na lista.
- A lista usa os preços do previsto fechado. Preço novo no cadastro só entra no próximo previsto.
- Os exemplos de texto e de medida desta seção são ilustrativos.
