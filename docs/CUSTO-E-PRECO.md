# Custo do móvel e preço sugerido

Tela: botão **Custo** no cartão do projeto (permissão `proj.custo`). Cálculo em `web/index.html`, no trecho entre
`/*@@CUSTO-INICIO@@` e `/*@@CUSTO-FIM@@*/` (testado fora do navegador por `tools/teste-custo.js`); parâmetros da
empresa em `servidor/financeiro.js` (`precificacao`), gravados em `cfg.fiscal.precificacao` por `emissor.salvar`.

## Custo
- **Materiais**: lista de corte do OpenCutList (CSV): chapa por m² ou chapa inteira com a perda do corte, fita com a
  folga, ferragem por unidade; preço da matéria-prima vindo das notas de compra. Itens à mão (frete, instalação, outros).
- **Mão de obra**: (horas de produção + horas de montagem) × valor da hora. O valor da hora é o do projeto ou, em branco,
  o padrão da empresa (botão "Usar este como padrão", só para quem tem `fin.config`). Ao salvar, o projeto guarda o valor
  usado: mudar o padrão depois não mexe nos projetos já salvos. Com horas e sem valor da hora (nem o padrão carregado),
  o custo não é salvo.
- Projeto antigo (sem horas) abre com o mesmo custo de antes.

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
