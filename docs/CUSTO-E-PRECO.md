# Custo do móvel e preço sugerido

Tela: botão **Custo** no cartão do projeto (permissão `proj.custo`). Cálculo em `web/index.html`, no trecho entre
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
