# Klistocch · financeiro completo e várias empresas na nuvem

Projeto escrito em 2026-11-02 (Opus), revisado duas vezes pelo Fable contra o código (20 achados da primeira revisão
incorporados; a segunda fechou a lógica para implantação, §13). Base: Klistocch na branch `nuvem-emissao-api` (PR #2:
NF-e por provedor, nuvem, papéis administrador/escritório) e SGPC `main` em `f313862`.

**Quem vai implantar lê nesta ordem**: §0 (o que o Felipe decidiu), §13 (decisões fechadas de implementação), §11
(fases), e só então §3–§8 como referência da regra que está implementando.

Duas mudanças de uma vez, que se apoiam uma na outra:

1. **Financeiro completo**: contas a receber e a pagar como títulos de verdade (baixa parcial, juros, multa, desconto,
   estorno, renegociação), contas bancárias e caixa com saldo, conciliação com o extrato, fluxo de caixa realizado e
   previsto, resultado por projeto (o que a marcenaria realmente ganhou em cada móvel), DRE gerencial, comissões e
   reserva técnica de arquiteto, DAS como conta a pagar.
2. **Várias empresas no mesmo servidor**: hoje é "uma instalação por empresa". Passa a ser uma plataforma com uma
   pasta de dados e um processo por empresa, painel do fornecedor, cobrança da assinatura e as proteções da nuvem do
   SGPC — mais as que faltavam lá para dados de dinheiro.

O código continua o mesmo no computador da marcenaria (Windows) e na nuvem: a empresa roda o `servidor/server.js` de
sempre; na nuvem, um **porteiro** na frente decide de qual empresa é cada pedido.

## 0. Decisões para o Felipe

Cada uma tem a opção recomendada primeiro. O resto do documento já está escrito com ela; trocar muda a seção indicada.

| # | Pergunta | Recomendado | Alternativa | Seção |
|---|---|---|---|---|
| D1 | "Várias empresas" são marcenarias clientes, cada uma isolada da outra? | Sim: cada empresa é um cliente da plataforma, com dados, usuários, chaves e backups só dela | Um grupo do mesmo dono vendo as empresas juntas (consolidado) fica para depois; por ora, um login por empresa | 8 |
| D2 | Como rodar várias empresas num servidor | **Porteiro + um processo por empresa** (o `server.js` de hoje, preso à pasta da empresa pelas permissões do Node) | Um contêiner por empresa (mais simples no código, trabalhoso de operar) · o modelo do SGPC (Postgres + worker: reescrever a gravação do Klistocch) | 8.1 |
| D3 | Endereço das empresas | `<empresa>.<domínio da plataforma>` (domínio a registrar) e, se a empresa quiser, domínio próprio apontando para ele | Só domínio próprio de cada empresa | 8.3 |
| D4 | As parcelas saem de dentro do projeto e viram títulos? | Sim, migração automática mantendo os ids (`pc…`) e o boleto ligado | Manter dentro do projeto e só acrescentar as baixas (limita relatório, estorno e permissões) | 3, 11 |
| D5 | Inadimplência bloqueia alguma coisa? | Só avisa (como o SGPC), com aviso forte ao agendar instalação | Impedir agendar instalação de cliente com atraso acima de X dias | 4 (R19) |
| D6 | Reserva técnica (RT) do arquiteto | Proporcional a cada recebimento do cliente | Uma conta única quando o projeto for quitado | 4 (R13) |
| D7 | Aprovação de pagamentos | Desligada; a empresa liga e define o valor a partir do qual precisa | Sempre ligada | 6 |
| D8 | Suporte do fornecedor vendo dados da empresa | Só com liberação do administrador da empresa, por 2 h, registrada | Nunca | 8.5 |
| D9 | Senha de dois fatores (código do celular) | Obrigatória para o painel do fornecedor; opcional para as empresas | Obrigatória para administrador e financeiro das empresas | 8.4 |
| D10 | O que fazer com o que já foi pago antes do financeiro novo (parcelas e contas com data de pagamento) | Viram movimentos numa conta "Antes do financeiro" (não entra no saldo dos bancos; o histórico e os relatórios continuam certos) | Contar só do dia da migração em diante (o passado fica só como data no título) | 11 |
| D11 | O boleto passa a cobrar multa e juros do atraso? | Sim: o boleto sai com os mesmos encargos do título (padrão 2% + 1% ao mês) | Boleto sem encargos (como hoje); juros só cobrados à mão | 4 (R7) |
| D12 | Regime de apuração do Simples (base do DAS estimado) | Competência: NF-e autorizadas no mês (é o padrão do Simples) | Caixa: o que foi recebido no mês (só o valor das parcelas, sem juros) | 4 (R14) |
| D13 | Dinheiro que chega sem título em aberto (boleto de parcela renegociada pago assim mesmo, pagamento a mais) | Entra como "valor a identificar" com aviso; o escritório decide (devolver, abater em outra parcela) | Recusar (perderia o registro de dinheiro que entrou de verdade) | 4 (R6) |


## 1. Onde o Klistocch está hoje

| Peça | Como está | Problema para o financeiro completo / várias empresas |
|---|---|---|
| A receber | `projetos.parcelas[]` (id fixo `pc…`, `valor`, `vence`, `pagoEm`, `cobranca` do boleto Asaas/Sicredi), editado inteiro pela tela "Pagamentos" | Não tem baixa parcial, juros/multa/desconto, forma de pagamento, conta onde entrou, quem baixou. Pagou = só uma data. Relatórios precisam varrer todos os projetos. |
| Inadimplência | calculada na tela (`derive`/`parcInfo`): parcela vencida sem `pagoEm` → inadimplente; ou marca manual no cliente com valor | Sem tolerância, sem dias de atraso por regra, sem bloqueio de nada (instalação, novo orçamento). |
| A pagar | coleção `contasPagar` (descrição, fornecedor em texto, valor, vence, pagoEm, 4 categorias, recorrente); nasce das duplicatas da NF-e de compra (`financeiro.contasDaNota`) | Fornecedor é texto solto; a próxima recorrência é criada **pela tela** (duas telas abertas = duas contas); "Desfazer" apaga a data do pagamento sem rastro. |
| Gravação | `/api/op` genérico: a tela manda `set`/`update`/`delete` de qualquer coleção (menos `notasFiscais`) | Para dinheiro, o servidor tem de validar cada operação; hoje a tela pode gravar qualquer campo, inclusive apagar uma conta paga. |
| Disco | `db.json` inteiro regravado 300 ms depois de cada mudança (com fsync); `gravarSincrono` só onde importa (NF-e) | Uma baixa confirmada na tela pode se perder se o servidor cair nesses 300 ms. O SGPC grava o diário **antes** da memória (`gravarOp`). |
| Repetição | a fila do navegador/celular reenvia quando a rede volta | Uma baixa reenviada vira duas baixas se não houver chave de operação. |
| Quem vê | na nuvem, qualquer usuário com sessão recebe **todas** as coleções em `/api/all` | Não dá para ter um usuário do escritório que não vê saldo bancário e contas a pagar. |
| Várias empresas | uma pasta `nuvem/` + `.env` + domínio por empresa (`nuvem/LEIA-ME.md` → "Mais de uma empresa") | Cada empresa nova é uma implantação manual; sem painel, sem cobrança, sem cota; a chave mestra é a mesma em todas se alguém copiar o `.env`. |
| Segredos | AES-256-GCM com chave `HMAC(mestra, 'klistocch|segredos')` | Mesma chave para todas as empresas que dividirem a mestra; um texto cifrado copiado de uma empresa abre na outra. |
| Celulares | uma chave de 12 números por empresa, igual em todos os aparelhos | Não dá para desligar só o celular perdido; trocar a chave obriga a reconfigurar todos. |
| Exportar / importar | `/api/export` devolve **todas** as coleções a qualquer sessão do escritório; `/api/import` (só administrador) grava todas as coleções, inclusive as que só o servidor grava (`notasFiscais`), sem validação | Furaria o recorte por perfil (§6) e a regra de que dinheiro só muda pelas rotas do financeiro |
| Boleto | sai sem multa, juros nem desconto (`cobranca.js:207-214`) | O banco não cobra nada pelo atraso; "juros que o banco cobrou" seria sempre zero |
| Arquivos | `/arquivo/<16 hex>.<ext>` só de tipos aceitos, `nosniff`, sem HTML/SVG | Falta cota por empresa (hoje até 400 MB por arquivo, sem limite total) e `Content-Security-Policy: sandbox` no que abre na tela. |

O que já está bom e fica: emissão de boleto com `emitindo` e "Liberar", webhook do Asaas com token comparado em tempo
constante, parcela paga nunca volta sem evento de estorno, `preservarCobranca`/`conflitosBoleto`, NF-e com número
reservado antes do envio, papéis administrador/escritório, limites de login, trava da pasta, drenagem no `docker stop`,
backup cifrado com conferência, restauração em pasta nova.

## 2. O que o SGPC ensina sobre financeiro

O SGPC tem **só contas a receber** (`receber`, um documento por título, com `pagamentos` parciais) e a regra de crédito
por cliente (`credito`, com `_regra = {tolerancia, suspenderApos}`). Não tem contas a pagar, juros, multa, desconto,
estorno, conciliação, fluxo de caixa nem DRE: nessa parte o Klistocch vai além. O que vem de lá:

| Do SGPC | Onde (SGPC `main`) | Como entra aqui |
|---|---|---|
| O servidor refaz o documento só com os campos permitidos; autor e data vêm do servidor, não do aparelho; data real (volta pela data); emissão ≤ vencimento; recebido ≤ valor | `finLimpa`, `dataOk` em `prod/local/core_src.js:1062-1093` | Validação das rotas `/api/fin/*` (§7) |
| Situação do cliente sempre calculada, nunca gravada | `situacaoCli` `core_src.js:1065-1071` | R3 e R18 |
| Só o administrador apaga; os outros cancelam | `core_src.js:1335` | R4 |
| Observações financeiras só para quem tem o financeiro | `semObsFin`/`vistaFin` `core_src.js:1008, 1061` | Recorte por perfil (§6) |
| Chave de operação: o mesmo envio de novo não grava duas vezes (24 h) | `X-Chave`, PR #58 | Chave de operação (§7), 72 h |
| Versão por documento: gravação com versão velha volta 409 | `X-Versao`, PR #58 | `v` do título (§7) |
| Sincronização externa só apaga o que sumiu quando a busca veio inteira | Bierheld, `core_src.js:881-946`, commit 4270c18 | Extrato do Asaas na conciliação (R17) |
| Parcelas em centavos inteiros, diferença na última | `gerarParcelas` em `nuvem/fiscal-br/src/venda.ts` (branch `feat/faturamento-venda-faturada`) | Plano de pagamento (R1) |

Erros que o SGPC já pagou para aprender e que aqui não entram:

- **Editar o título apagava recebimento lançado por outra pessoa** (G7/B1, PR #36). Aqui a baixa é um movimento à
  parte; editar o título nunca regrava as baixas.
- **"Hoje" em UTC na nuvem** (G7/B4): depois das 21h o vencimento de amanhã já contava como hoje. R16.
- **Limite comparado em número com vírgula** (G7/B5): pedido que fechava exatamente no limite dava "excedido". Aqui tudo
  é centavo inteiro.
- **Remover recebimento sem rastro** (manda `null`, sobra só o log). Aqui só existe estorno, com motivo.
- **`>` numa regra e `>=` na outra** (inadimplente × suspensão automática). Aqui uma função só, testada no dia do limite.
- **A mesma conta da situação copiada em três arquivos** (servidor, tela, app do vendedor). Aqui o servidor calcula e
  manda pronto.
- **O vendedor recebe os títulos de todos os clientes** e guarda no navegador. Aqui o servidor recorta por perfil.
- **Regra fora da faixa vira zero sem avisar** (`tolerancia`, `limite`). Aqui é recusada com a explicação.
- **Edição sem versão: a última gravação vence** (PENDENCIAS.md:47, 276). Aqui a versão é obrigatória.

## 3. Financeiro completo: modelo de dados

Coleções novas, todas só do escritório (nunca vão ao celular) e **só gravadas pelo servidor** (entram em `SO_SERVIDOR`;
a tela chama rotas `/api/fin/*`, como já faz com as notas fiscais).

**Dinheiro em centavos inteiros** nas coleções novas (`valor: 150000` = R$ 1.500,00). Conta de juros e rateio em
centavos com arredondamento declarado (meio para cima); a diferença de um rateio vai para a última parcela, como o
`pgGerar` já faz. Os campos antigos em reais (`projetos.valor`) são convertidos na entrada (`Math.round(v * 100)`).

| Coleção | Para quê | Campos principais |
|---|---|---|
| `contasFin` | onde o dinheiro está: caixa, cada conta bancária, carteira do Asaas, maquininha, cartão de crédito da empresa | `nome`, `tipo` (`caixa`/`banco`/`asaas`/`adquirente`/`cartao`/`historico`), `banco`, `agencia`, `conta` (só os 4 últimos na tela), `saldoInicial`, `saldoInicialEm`, `ativa` |
| `categorias` | plano de contas gerencial (2 níveis), com o grupo da DRE | `nome`, `tipo` (`receita`/`despesa`), `pai`, `grupoDre` (`receita_bruta`, `deducoes`, `custo_material`, `custo_terceiros`, `comissoes`, `despesas_fixas`, `pessoal`, `financeiras`, `impostos_lucro`, `investimento`, `transferencia`), `ativa` |
| `fornecedores` | quem a marcenaria paga | `nome`, `cpfCnpj` (chave quando vem da NF-e de compra), `tipo` (`material`/`terceiro`/`arquiteto`/`servico`/`imposto`/`outro`), `pix`, `banco`, `contato` |
| `titulos` | cada valor a receber ou a pagar (uma parcela = um título) | ver abaixo |
| `movimentos` | cada entrada ou saída de dinheiro de verdade numa conta | ver abaixo |
| `extratos` | linhas importadas do banco (OFX) ou do Asaas, para conciliar | `contaFinId`, `data`, `valor` (com sinal), `descricao`, `idBanco` (FITID do OFX), `movimentoId` (quando conciliado), `importadoEm` |
| `recorrencias` | despesas e receitas que se repetem (aluguel, energia, pró-labore, contador) | `descricao`, `fornecedorId`, `categoriaId`, `valor`, `dia`, `cada` (`mes`), `inicio`, `fim`, `ultimaGerada` (competência `AAAA-MM`) |
| `fechamentos` | meses fechados (nada com data dentro deles muda sem reabrir) | `mes`, `fechadoPor`, `fechadoEm`, `reaberto: [{por, em, motivo}]` |

**Título** (`titulos/<id>`):

```
{ id, tipo: 'receber'|'pagar', numero: 'Parcela 2/5', descricao,
  pessoa: { clienteId | fornecedorId }, projetoId?, notaChave?, nfeRef?,   // de onde veio
  origem: 'projeto'|'nota_compra'|'nfe'|'manual'|'recorrencia'|'comissao'|'das'|'renegociacao',
  categoriaId, competencia: 'AAAA-MM', emissao, vence, valor,              // valor original em centavos
  encargos: { multaPct, jurosMesPct, descontoAte?, descontoValor? },        // padrão da empresa, editável
  formaPrevista: 'boleto'|'pix'|'cartao_credito'|'cartao_debito'|'dinheiro'|'transferencia'|'cheque',
  cobranca?: { … o mesmo objeto de hoje do boleto … },
  status: 'aberto'|'parcial'|'quitado'|'cancelado'|'renegociado',          // derivado das baixas, gravado para filtrar
  pago: 0,                                                                  // soma do principal baixado (centavos)
  canceladoEm?, canceladoPor?, motivoCancelamento?,
  substituidoPor?: [ids], substitui?: [ids],                                // renegociação
  aprovacao?: { pedidaPor, aprovadaPor, em },                               // só a pagar, se a empresa ligar
  v: 3,                                                                     // versão: toda alteração exige a versão atual
  criadoPor, criadoEm, alteradoPor, alteradoEm }
```

**Movimento** (`movimentos/<id>`) — nunca é editado nem apagado; errou, estorna:

```
{ id, tipo: 'recebimento'|'pagamento'|'transferencia'|'ajuste'|'estorno',
  contaFinId, data, tituloId?, contaDestinoId? (transferência),
  principal, juros, multa, desconto, tarifa,                                // centavos; tarifa = do boleto/cartão
  valor,                                                                    // o que entrou/saiu na conta: principal + juros + multa − desconto − tarifa
  forma, documento?, comprovante? (id em arquivos/), observacao,
  estornoDe?, estornadoPor?, conciliadoCom? (id em extratos),
  chave: '<chave de operação do pedido>',                                   // idempotência
  criadoPor, criadoEm, ip }
```

O saldo de uma conta é `saldoInicial + Σ movimentos` (com sinal). Nada de saldo gravado que possa divergir: o
servidor calcula e guarda em memória, recalculando ao ligar. Conta `adquirente` e `cartao` podem ficar negativas (o
cartão negativo é a fatura em aberto); a do Asaas também, quando um estorno chega depois de o dinheiro ter ido para o banco.

Os encargos de cada movimento têm grupo fixo na DRE, sem depender da categoria do título: juros e multa recebidos →
receitas financeiras; desconto concedido → deduções; juros e multa pagos e tarifas → despesas financeiras; desconto
obtido → receitas financeiras. O `principal` segue a categoria do título.

Migração (D10): o que já tinha data de pagamento vira movimento na conta especial **"Antes do financeiro"** (tipo
`historico`, fora do saldo dos bancos e do fluxo), com a data de pagamento original. Assim "pago = Σ baixas" vale para
todo título, inclusive os antigos, e o resultado por projeto enxerga o passado.

## 4. Regras

Numeradas para os testes citarem (`R7` no nome do teste).

**Títulos**

- **R1 · A receber nasce do projeto.** "Pagamentos" do projeto continua sendo a tela do plano (entrada + parcelas), mas
  salva por `POST /api/fin/plano {projetoId, parcelas, v}`: o servidor cria/atualiza os títulos `receber` do projeto.
  Parcela com baixa (`pago > 0`) não muda de valor nem sai; com boleto ativo vale a regra de hoje (`conflitosBoleto`).
  A soma diferente do valor do projeto avisa, não impede (como hoje).
- **R2 · A pagar nasce da NF-e de compra** (duplicatas, como `contasDaNota` faz hoje, agora com `fornecedorId` pelo
  CNPJ do emitente), da recorrência (R10), da comissão (R13), do DAS (R14) ou à mão.
- **R3 · Status é consequência.** `pago === 0` → aberto; `0 < pago < valor` → parcial; `pago >= valor` → quitado.
  Vencido não é status: é `vence < hoje` com saldo. Assim nunca há "vencido" desatualizado gravado.
- **R4 · Cancelar** só título sem baixa e sem boleto ativo, com motivo. Com boleto ativo, o botão cancela primeiro o
  boleto no banco (Asaas/Sicredi pela API) e só então o título; boleto `emitindo` precisa ser resolvido antes (conferir
  ou "Liberar", como hoje). Cancelado não some: fica na lista com filtro.
  Apagar de verdade só título lançado à mão, sem baixa, no mesmo dia (erro de digitação).
- **R5 · Renegociar** = cancelar o saldo de um ou mais títulos (com os boletos cancelados no banco, como R4) e criar
  títulos novos ligados (`substitui`/`substituidoPor`), com juros embutidos se a marcenaria quiser. O histórico mostra a
  cadeia. Se o cliente pagar o boleto antigo mesmo assim (o Sicredi baixa no dia seguinte), vale R6.

**Baixas**

- **R6 · Baixa parcial** permitida: o movimento leva `principal` ≤ saldo. Na baixa feita na tela, pagamento a maior
  vira `juros`/`multa` (se dentro do calculado) ou é recusado com a explicação. **Dinheiro informado pelo banco nunca é
  recusado** (D13): se o título já não tem saldo (cancelado, renegociado, quitado) ou o valor passa do saldo, o movimento
  entra com o excedente como **"valor a identificar"** do cliente, aparece em alerta no Resumo e o escritório decide
  (devolver, abater em outra parcela). É o mínimo de "crédito do cliente"; o resto do crédito fica para depois (§12).
- **R7 · Juros e multa** sugeridos na tela pela regra do título (padrão da empresa: multa 2%, juros 1% ao mês pró-rata
  por dia corrido, a partir do dia seguinte ao **vencimento efetivo**: o vencimento, ou o próximo dia útil se cair em fim
  de semana/feriado). Sempre editáveis na baixa; o desconto idem. A tela mostra a conta ("3 dias de atraso: multa
  R$ 30,00 + juros R$ 1,50"). **O boleto sai com os mesmos encargos** (D11): no Asaas `fine`, `interest` e `discount` na
  criação da cobrança; no Sicredi os campos equivalentes da emissão — nomes a conferir na homologação dos dois.
- **R8 · Estorno** cria um movimento `estorno` **com data própria** (hoje, ou a data do evento do banco) e os valores
  negativos do original, e devolve o saldo ao título; o original ganha `estornadoPor` e continua no mês dele. O
  fechamento (R15) é conferido pela data do estorno, então estornar uma baixa de mês fechado não reescreve aquele mês.
  Estorno do Asaas (`PAYMENT_REFUNDED`) gera o estorno sozinho, mesmo que o dinheiro já tenha ido para o banco (a conta do
  Asaas fica negativa até a transferência de volta). O webhook **sempre responde 200** e guarda o evento; se não der para
  aplicar (título que não existe mais, conta desativada…), vira pendência no Resumo — o Asaas para a
  fila de avisos depois de respostas de erro.
- **R9 · Boleto pago** vira movimento na conta `asaas` (ou na conta do Sicredi) com `principal` = valor da parcela,
  `juros`/`multa` = o que o banco cobrou a mais e `tarifa` = valor − líquido (`netValue`). **Um movimento por cobrança**:
  a chave do movimento é `banco:<id da cobrança>`; `PAYMENT_CONFIRMED` e `PAYMENT_RECEIVED` (os dois viram "paga" hoje,
  `cobranca.js:28-33`) e a verificação de 3 em 3 horas, que vê o mesmo pagamento de novo, não criam outro. Diferença de
  líquido que chegue depois vira um movimento `ajuste`. `RECEIVED_IN_CASH` (marcado como recebido em dinheiro no Asaas)
  não passou pela conta do Asaas: entra no caixa com aviso "confirme onde entrou". A transferência do saldo do Asaas para
  o banco é uma `transferencia` (lançada à mão ou pela conciliação).

**Recorrências, comissões, impostos**

- **R10 · Recorrência gerada pelo servidor**, uma vez por competência: ao ligar e todo dia às 6h, para cada
  recorrência ativa cria o título da competência seguinte se ainda não existe (id `rc<recorrência>-<AAAA-MM>`: gerar duas
  vezes dá o mesmo id). Substitui o "ao marcar como paga, cria a do mês seguinte" da tela.
- **R11 · Cartão de crédito recebido** (maquininha): o recebimento entra na conta `adquirente` pelo valor bruto, com
  `tarifa` (taxa da maquininha, cadastrada por bandeira/parcelas). O repasse (D+30 ou parcelado) é uma **transferência
  prevista** adquirente → banco, que aparece no fluxo mas não é receita; quando cai, é conciliada com o extrato. Nada
  conta duas vezes na DRE.
- **R12 · Cartão de crédito da empresa** (compra de material no cartão): cada compra é um `pagamento` na conta `cartao`
  (baixando o título do fornecedor, se houver); o saldo negativo do cartão é a fatura. Pagar a fatura é uma
  **transferência** banco → cartão, prevista no vencimento da fatura. A despesa entra uma vez só, na compra.
- **R13 · Comissão e reserva técnica (RT) do arquiteto**: no projeto, "indicado por arquiteto X, RT 10%". Cada
  recebimento do cliente gera a parte da RT como título `pagar` ao arquiteto (proporcional ao recebido) — ou, se a
  marcenaria preferir, uma única conta quando o projeto for quitado. Escolha por empresa (D6).
- **R14 · DAS**: no dia 1º, o DAS estimado do mês anterior vira título `pagar` vencendo no dia 20, marcado
  "estimado"; o escritório troca pelo valor da guia do contador. A base segue o regime de apuração (D12): competência =
  NF-e autorizadas no mês; caixa = `principal` dos recebimentos do mês (sem juros e multa, que não são receita bruta do
  Simples). `financeiro.faturamento` passa a ler os movimentos em vez de `projetos.parcelas`. Sem alíquota (anexo sem
  tabela e sem alíquota informada) não gera título: gera aviso.

**Datas, fechamento, conciliação**

- **R15 · Fechar o mês**: administrador ou financeiro fecha `AAAA-MM`; daí em diante nenhum movimento com data nesse
  mês é criado, e um estorno de movimento desse mês sai com a data de hoje (R8). A competência não trava: uma NF-e de compra
  que chega atrasada entra com a competência certa, com o aviso "a DRE de um mês fechado vai mudar". Reabrir exige motivo
  e fica registrado.
- **R16 · Datas** no fuso de São Paulo (`TZ=America/Sao_Paulo` no contêiner; no Windows, o do computador). Dia útil:
  sábados, domingos e feriados nacionais (fixos + Carnaval, Sexta-feira Santa e Corpus Christi pela Páscoa); feriado
  municipal cadastrável por empresa.
- **R17 · Conciliação**: importar o OFX do banco (texto, lido sem biblioteca) ou puxar o extrato do Asaas; cada linha
  procura movimento da mesma conta com o mesmo valor e data ±3 dias ainda não conciliado; achou um só → sugere; a pessoa
  confirma. Linha sem par: "criar movimento" (tarifa bancária, PIX recebido sem título…). Linha importada duas vezes é
  ignorada: a chave é conta + FITID do OFX (o FITID se repete entre bancos e contas) ou, se o banco não mandar FITID,
  conta + data + valor + descrição.

**Inadimplência**

- **R18 · Situação do cliente**, calculada pelo servidor numa função só e mandada pronta à tela: em aberto (saldo dos
  títulos `receber` não cancelados), vencido (saldo com vencimento efetivo < hoje, R7), dias de atraso (do título vencido
  mais antigo, dias corridos desde o vencimento efetivo), **inadimplente = atraso > tolerância** (padrão 5 dias; 0 = no dia seguinte ao vencimento), **suspenso =
  marcado à mão com motivo, ou atraso > "suspender após"** (padrão desligado). O mesmo `>` nas duas, com teste em
  tolerância − 1, tolerância e tolerância + 1. Regra fora da faixa (negativa, acima de 365) é recusada com mensagem.
- **R19 · Efeito**: selo no cliente e no projeto, bloco "Inadimplentes" no Início, e aviso ao agendar instalação ou
  produção de cliente inadimplente ("parcela de R$ … vencida há … dias"). Só avisa (D5). A marca manual de hoje
  (`clientes.inadimplente` + `devido`) migra para "suspenso à mão" com o motivo "valor em aberto informado: R$ …".
- **R20 · Cobrar**: botão do WhatsApp com o valor atualizado (juros/multa de R7), segunda via do boleto (o Asaas
  recalcula), link do PIX. Régua automática de cobrança fica fora (§12).

## 5. Telas

Aba **Financeiro** (só quem tem permissão de ver o financeiro), com sub-abas:

1. **Resumo**: saldo de cada conta e total; a receber e a pagar de hoje, desta semana e vencidos; próximos 30 dias em
   barras; alertas (conta vencida, título sem categoria, extrato com linhas para conciliar, mês anterior aberto).
2. **A receber** e **A pagar**: lista por vencimento com filtros (período, situação, cliente/fornecedor, projeto,
   categoria, conta), seleção múltipla para baixar em lote; botão **Receber/Pagar** abre a baixa (valor sugerido com a
   conta de juros/multa explicada, conta, forma, data, comprovante). Cada título mostra o histórico (criado, alterado,
   baixas, estornos, quem e quando).
3. **Contas e extrato**: saldo por conta, movimentos, transferência entre contas, importar OFX, conciliar.
4. **Fluxo de caixa**: diário/semanal/mensal, realizado (movimentos) e previsto (títulos em aberto pelo vencimento),
   saldo inicial = saldo das contas hoje. Explica na própria tela o que entra em cada número (padrão do SGPC).
5. **Resultado por projeto**: valor vendido, recebido, a receber; custo de material (notas de compra ligadas ao projeto
   + custo do SketchUp/OpenCutList quando não houver nota), terceiros, RT/comissão, DAS estimado sobre o recebido;
   **margem real × margem orçada**. É o relatório que mais muda a decisão de preço numa marcenaria.
6. **DRE gerencial** por mês (pelo `grupoDre` das categorias), regime de caixa por padrão e de competência como opção.
7. **Cadastros**: contas financeiras, categorias (vem com um plano pronto para marcenaria), fornecedores, formas de
   pagamento e taxas da maquininha, encargos padrão (multa/juros), feriados municipais.

No projeto, "Pagamentos" continua igual para quem usa, com um botão **Receber** por parcela. O celular da obra não vê
nada do financeiro (como hoje).

## 6. Quem pode o quê

Hoje são dois papéis (administrador e escritório) e na nuvem qualquer sessão recebe todas as coleções. Passa a ser
**perfil com permissões**, como o SGPC (`PERFIS_PADRAO`, `permDe`: perfil sem permissão fica sem acesso, nunca "sem
restrição"), com quatro perfis prontos e a empresa podendo criar outros:

| Permissão | Administrador | Financeiro | Escritório | Celular da obra |
|---|---|---|---|---|
| Clientes, projetos, agenda, compras | ✓ | ✓ | ✓ | só o recorte de hoje |
| Plano de pagamento do projeto e **receber** parcela (`fin.receber`) | ✓ | ✓ | ✓ (a empresa pode tirar) | — |
| Ver todo o financeiro: saldos, a pagar, extrato, relatórios (`fin.ver`) | ✓ | ✓ | — | — |
| Lançar e pagar contas (`fin.pagar`) | ✓ | ✓ | — | — |
| Estornar, cancelar, renegociar (`fin.estornar`) | ✓ | ✓ | — | — |
| Aprovar pagamento acima do limite (`fin.aprovar`, se ligado) | ✓ | — (configurável) | — | — |
| Fechar e reabrir mês, contas bancárias, categorias, encargos (`fin.config`) | ✓ | ✓ | — | — |
| Custo e margem do projeto (`proj.custo`) | ✓ | ✓ | — (configurável) | — |
| Banco/Asaas, certificado, NF-e, backup, usuários, aparelhos, suporte | ✓ | — | — | — |

O servidor aplica, não a tela:

- `/api/all` e `/api/changes` mandam a cada sessão só o que o perfil lê (como `LER` e `vistaCol` do SGPC): sem `fin.ver`,
  `titulos` vem só com os `receber` (e sem `obs`), `contasFin` só com `id`/`nome`/`tipo` (para escolher onde entrou o
  dinheiro), e não vêm `movimentos` de pagamento, `extratos`, `fechamentos`, `fornecedores`, `notas` com preço.
- Cada rota `/api/fin/*` confere a permissão da ação. A aprovação (D7), quando ligada, impede quem lançou de aprovar o
  próprio pagamento.
- `/api/export` passa pelo mesmo recorte (cada um exporta o que pode ver; a cópia completa é do administrador) e
  `/api/import` nunca grava as coleções que só o servidor grava (`notasFiscais`, `titulos`, `movimentos`…): importar dados
  financeiros é uma rotina própria, com validação e diário.
- Mudar o perfil de alguém derruba as sessões dele (já é assim ao rebaixar um administrador).

## 7. Gravar dinheiro sem perder nem duplicar

- **Diário antes da memória** (regra do SGPC, `gravarOp`): **toda** gravação — não só as do financeiro — é escrita
  numa linha de `dados/diario.jsonl` com `fsync` **antes** de mudar a memória e responder. Ao ligar, o servidor lê o
  `db.json` e reaplica as linhas do diário com `seq` maior que o do `db.json`. Quando o `db.json` é gravado, o diário é
  cortado até aquele `seq`. Assim "a tela disse que gravou" sempre está no disco. Só o financeiro no diário não serve:
  um projeto novo perdido entre duas baixas deixaria o título dele sem projeto ao reaplicar. Custo: um `fsync` por
  gravação, pouco para o movimento de uma marcenaria.
- **Chave de operação**: a tela gera um id por clique (`op…`, aleatório) e manda junto; o servidor guarda as chaves das
  últimas 72 h na coleção `chavesOp` do próprio `db.json` (`chave → {em, status, corpo}`, corpo até 4 KB, podada ao
  ligar e uma vez por hora) — assim passam pelo diário e sobrevivem à empresa fechar por falta de uso e ao servidor
  reiniciar; o diário sozinho não serviria, porque é cortado a cada gravação do `db.json`. A chave também fica no
  movimento. A mesma chave de novo devolve a resposta da primeira vez, sem gravar outra baixa. É o que torna seguro a
  fila do navegador reenviar.
- **Versão do título** (`v`): alterar ou baixar exige a versão que a tela viu; se mudou no meio (outra pessoa baixou),
  volta 409 "este título mudou, confira" e a tela recarrega.
- **Validação no servidor**: valores inteiros positivos, datas válidas, conta ativa, categoria do tipo certo, título
  da empresa, mês aberto, saldo suficiente para o principal. A tela valida antes só para ajudar.
- **Registro (auditoria)**: cada operação grava `{em, usuario, ip, rota, antes, depois}` em
  `dados/auditoria/AAAA-MM.jsonl` (só acrescenta; entra no backup). A tela mostra o histórico de cada título.

## 8. Várias empresas no mesmo servidor

### 8.1 Três jeitos, um escolhido

| | A · um contêiner por empresa | B · modelo do SGPC (Postgres + worker) | **C · porteiro + um processo por empresa** |
|---|---|---|---|
| Separação entre empresas | do sistema operacional (a mais forte) | banco e papel do Postgres por empresa | processo próprio + permissões do Node: lê só o programa e a própria pasta, grava só na própria pasta, não abre outros processos |
| Memória | ~70 MB por empresa, sempre ligada | dividida | ~50 MB por empresa **aberta**; fecha após 15 min sem uso |
| Mudança no código | quase nenhuma | grande: o `server.js` usa arquivos de verdade em fluxo (fotos de 20 MB, SketchUp de 400 MB, backup em streaming); teria de ir para um sistema de arquivos sobre o banco | média: o porteiro é novo; a empresa roda o `server.js` de hoje |
| Mesmo código no Windows e na nuvem | sim | o SGPC conseguiu, com esforço | sim |
| Operar (empresa nova, atualizar, cobrar) | um compose por empresa, à mão ou por script | painel e cobrança prontos | painel e cobrança no porteiro |

**C** fica com o melhor dos dois: a separação por processo e pasta, sem reescrever a gravação, e o painel/cobrança do
SGPC. As permissões do Node foram testadas no Node 22.22.0 desta base: leitura de outra pasta → `ERR_ACCESS_DENIED`;
abrir processo ou worker → `ERR_ACCESS_DENIED`; o processo ouve num socket dentro da própria pasta e recebe a chave pela
ligação com o porteiro.

O que essas permissões **não** cobrem, e como fica coberto:

- **Rede**: testado — o processo da empresa A conseguiu conversar com o socket da empresa B. Por isso o porteiro dá a
  cada processo, na partida, um **token próprio**, e o processo recusa qualquer pedido sem ele (`X-Klistocch-Porteiro`,
  comparado em tempo constante). A não conhece o token de B. As sessões também são de cada empresa (o processo de A não
  tem cookie válido de B).
- **Variáveis de ambiente**: o processo nasce com o ambiente limpo (só `PATH`, `TZ`, `NODE_ENV` e as variáveis da
  própria empresa), como o SGPC faz com o worker (`env: {}`, `nuvem/app/inquilinos.ts:223`); nunca herda a mestra nem a
  chave do balde.
- **Código hostil**: a documentação do Node diz que as permissões não são uma jaula contra código malicioso. Aqui o código
  é nosso: elas existem para que um erro (um caminho mal montado) nunca alcance a pasta de outra empresa. Reforço possível
  na fase 7: um usuário do sistema por empresa (o porteiro precisaria iniciar como administrador do sistema). Se um dia
  houver código de terceiros rodando por empresa, o passo seguinte é A para essas.

### 8.2 Desenho

```
Internet ─► Caddy (HTTPS; certificado só para endereço que o porteiro confirma)
              │  X-Real-IP = endereço real; apaga X-Forwarded-Host
              ▼
           Porteiro (Node, sem dependências)            /dados/plataforma/  empresas.json, auditoria, assinaturas
              │  painel.<domínio>  → painel do fornecedor
              │  <domínio>/webhooks/asaas → assinatura das empresas
              │  <slug>.<domínio> ou domínio próprio → empresa
              ▼  socket /dados/empresas/<slug>/kl.sock + token do processo em todo pedido
           Processo da empresa: servidor/server.js com KLISTOCCH_NUVEM=1, ambiente limpo
              --permission  lê: programa + /dados/empresas/<slug>   grava: /dados/empresas/<slug>
              --max-old-space-size=256
              chave da empresa e token: lidos da entrada padrão na partida, antes de abrir o config.json
```

### 8.3 O porteiro

1. **Qual empresa**: só pelo endereço. `<slug>.<domínio>` com slug `^[a-z][a-z0-9-]{2,30}$` (sem hífen no fim) e fora da
   lista reservada (`www`, `painel`, `api`, `admin`, `suporte`, `status`…), ou um domínio próprio cadastrado no painel.
   Endereço desconhecido, empresa encerrada ou formato inválido → a mesma página 404 "Endereço não encontrado". Nunca
   existe empresa padrão (regra do SGPC, `nuvem/lib/banco.ts:37`).
2. **Certificado**: Caddy `on_demand_tls` pergunta `/tls-permitido` (só na rede interna; por fora, 404), que libera o
   domínio, `painel`, e empresas e domínios próprios existentes (SGPC `nuvem/app/servidor.ts:77-81`).
3. **Cabeçalhos**: apaga `X-Forwarded-Host` (o `origemOk` do SGPC aceitava esse cabeçalho; deixá-lo passar furaria a
   proteção contra outro site, `servidor.ts:251-256`) e qualquer `X-Klistocch-*` que venha de fora; repassa o `X-Real-IP`
   do Caddy (obrigatório: pelo socket o endereço da conexão vem vazio, e sem ele todas as travas de senha cairiam na
   mesma chave) e `X-Forwarded-Proto: https` (sem ele o servidor não marca o cookie como `Secure`, e o navegador recusa
   o `__Host-`: ninguém entraria). Põe o token do processo. O processo confia nesses cabeçalhos só com o token certo.
   A lista de domínios da empresa (para o `hostOk`) vai na partida. Mudança de domínio, módulo ou fuso não altera o
   processo aberto: `reabrir()` (`processos.js`) fecha a empresa e o próximo pedido a abre com os dados novos (13.8, item a).
   Ainda não há chamada de produção para `reabrir()`. Mudança de estado e de cota: blocos 3 e 7.
4. **Limites antes de acordar a empresa** (SGPC PR #45): `Content-Length` acima do permitido para a rota → 413 sem
   abrir nada (64 KB para entrar, 2 MB para dados, 20 MB para foto, 400 MB só para `/api/arquivo`); 60 s sem chegar
   nada → 408; recebendo mais de 512 MB ao mesmo tempo no total → 503. O processo da empresa confere a sessão antes de
   ler o corpo (já é assim).
5. **Senhas erradas somadas entre empresas**: além do limite por empresa, o porteiro conta por endereço o total de
   logins errados em todas (60 por hora → 1 h bloqueado). Quem tenta a mesma senha em 50 empresas é barrado no porteiro.
   No SGPC, pelo que lemos, as tentativas ficam na memória de cada empresa e se perdem quando ela fecha; aqui as travas passam a ser gravadas na pasta da empresa (e as do porteiro na dele).
6. **Ciclo de vida**: acorda a empresa no primeiro pedido (até 30 s para ficar pronta; o pedido espera), fecha depois
   de 15 min sem pedido **e sem nada em andamento** (NF-e em envio, boleto `emitindo`, verificação de pagamentos, backup;
   o SGPC também só fecha sem trabalho pendente, `inquilinos.ts:280`). Uma tela aberta pergunta a cada 3 s, então a empresa
   em uso não fecha. Antes de fechar, a empresa diz ao porteiro quando é a próxima tarefa dela (recorrências às 6h, DAS no
   dia 1º, verificação do Sicredi de 3 em 3 horas, que não tem aviso automático, lembretes) e o porteiro a acorda nessa
   hora. Reinicia sozinha se cair, com espera crescente; três quedas em 10 min → aquela empresa mostra "em manutenção" e o painel avisa, as outras
   seguem. O porteiro trata `uncaughtException`/`unhandledRejection` registrando e seguindo (no processo principal do SGPC
   não encontramos esse tratamento; lá, uma rejeição solta derrubaria todas as contas).
7. **Um dono por empresa**: a trava da pasta que já existe (batida a cada 10 s) impede dois processos na mesma empresa.
   Troca de versão como hoje (alguns segundos fora, o Caddy segura por 30 s). A troca sem parar do SGPC (azul/verde,
   `nuvem/app/repasse.ts`) fica para quando passar de ~30 empresas.
8. **Registro das empresas**: `/dados/plataforma/empresas.json` (gravação segura com cópia, como `usuarios.json`):
   `slug`, `nome`, `cnpj`, `estado` (`teste`, `ativa`, `atrasada`, `so_leitura`, `suspensa`, `encerrando`, `encerrada`),
   `bloqueioOrigem` (`painel`/`cobranca`: o pagamento não desfaz bloqueio do painel, regra do SGPC), `dominios`,
   `chave` (cifrada), `cota`, `modulos`, `assinatura`, `criadaEm`. Poucas empresas: arquivo basta; sem Postgres.

**Situação (28/12/2026):** o porteiro liga um processo por empresa (`nuvem/porteiro/processos.js`), guarda os avisos de
fora com a empresa fechada (`nuvem/porteiro/avisos.js`) e tem programa próprio (`nuvem/porteiro/ligar.js`). Testado com
servidor de verdade (`tools/teste-porteiro-isolamento.js`, `tools/teste-empresa-processo.js`), mas ainda fora do
`docker-compose` e do ar. Continuam valendo os testes do cadastro e do porteiro (`tools/teste-porteiro-empresas.js`,
`tools/teste-porteiro.js` e, com duas empresas de verdade, `tools/teste-porteiro-real.js`). Certificado curinga
`*.marceneiro.app` pela Cloudflare, decidido em 26/12/2026; o `/tls-permitido` fica para quando houver domínio próprio.
Limites: 60 erros em 1 h, somados entre as empresas, travam o endereço por 1 h; a chave do campo conta cada chave errada
diferente uma vez por endereço. Já feitos no bloco 2b: o limite de 512 MB recebidos ao mesmo tempo no total
(`porteiro.js`), a conferência do token pela empresa (`servidor/server.js`) e o registro de `uncaughtException` e
`unhandledRejection` (`ligar.js`). Detalhes em 13.8.

### 8.4 Chaves e dados de cada empresa

- **Chave própria por empresa**: 32 bytes aleatórios, guardados no registro cifrados pela chave mestra (AES-256-GCM, com o
  id fixo da empresa, 16 caracteres hexadecimais, como dado associado; trocar o endereço não desfaz a cifra). A mestra fica só no porteiro. Na partida, o porteiro escreve a chave da empresa (e o token)
  na entrada padrão do processo, que lê tudo de uma vez antes de abrir o `config.json` — `segredo.protegerTudo` e a chave
  do backup são usados logo na carga, de forma síncrona (testado com as permissões ligadas). Nem variável de ambiente, nem
  arquivo. `ambiente.js` passa a aceitar esse modo no lugar de `KLISTOCCH_CHAVE_MESTRA`. `segredo.js` passa a derivar de `HMAC(chave da empresa,
  finalidade)`, e cada senha guardada leva a empresa e o campo como dado associado: um texto cifrado copiado de uma
  empresa (ou de outro campo) para outra não abre. No SGPC a chave de cada conta é `HMAC(mestra, 'cliente|'+slug)`: não
  dá para trocar a mestra sem perder tudo, nem apagar uma empresa só. Aqui, **trocar a mestra** é recifrar as chaves do
  registro, e **encerrar** uma empresa é apagar a chave dela no fim do prazo: os backups dela ficam ilegíveis.
- **Sessão**: cookie `__Host-kl_sessao` (preso ao endereço exato, `Secure`, `Path=/`, `HttpOnly`, `SameSite=Lax`).
  Para o navegador, `a.dominio` e `b.dominio` são o "mesmo site", então `SameSite` não separa empresas; o prefixo
  `__Host-` impede que uma empresa grave cookie na outra, e o Origin exato (`origemOk`, já existe) impede que a tela de uma
  grave na outra.
- **Primeiro administrador por convite**: o painel cria a empresa e gera um link de uso único (48 h) para o dono definir
  a senha. Acaba a senha inicial no `.env` (`KLISTOCCH_ADMIN_SENHA`).
- **Dois fatores** (D9): código de 6 números do aplicativo autenticador (TOTP, RFC 6238, feito com `crypto`, sem
  biblioteca), com códigos de recuperação.
- **Celulares por aparelho**: o administrador gera um código de uso único (QR, 10 min); o app troca por uma chave só
  daquele aparelho (guardada como sha256). Configurações → Aparelhos lista nome e último uso, e desliga um só. A chave de 12
  números fica para o computador da marcenaria e para a transição.
- **Arquivos**: `Content-Security-Policy: sandbox` nos arquivos e no DANFE (o PDF abre, script não roda); na tela, CSP
  com `frame-ancestors 'none'` e `connect-src 'self' https://viacep.com.br`. Cota por empresa (padrão 20 GB, no painel),
  conferida antes de aceitar o envio.
- **Boletos da empresa**: o webhook do Asaas dela continua em `https://<slug>.<domínio>/webhooks/asaas` com o token
  dela; passa a guardar os ids de evento dos últimos 30 dias (repetido não grava de novo, como `eventos_gateway` do SGPC).
- **Saída para a internet**: o processo fala com Asaas, Sicredi, Focus/Nuvem Fiscal, Receita e Google. As permissões do
  Node não limitam rede; não há código de terceiros rodando, então fica assim (registrado como limite conhecido).
- **Registros sem dado pessoal**: nada de CPF/CNPJ completo, corpo de pedido, chave ou endereço com `?k=` nos logs.

### 8.5 Painel do fornecedor (`painel.<domínio>`)

Do SGPC (`nuvem/lib/operadores.ts`, `nuvem/app/painel.ts`): operadores com scrypt (senha ≥ 10), sessão de 12 h só no
cookie (no disco o sha256), `SameSite=Strict`, gravações com cabeçalho `x-painel` e Origin igual ao endereço, salt falso
para login inexistente, troca de senha derruba as sessões, restaurar exige digitar o slug. Acrescenta o que lá ficou
fraco: **dois fatores obrigatório**, **papéis** (dono: tudo; suporte: estado, uso e convites; cobrança: assinaturas),
erro sem detalhe interno (lá o 500 devolve `e.message`), auditoria só de acréscimo.

O operador cria empresa, envia o convite, muda estado, módulos e cota, roda backup/prova/restauração, exporta os dados
para a empresa e encerra. **Não lê os dados da empresa.** Suporte com dados (D8): o administrador da empresa libera em
Configurações → Suporte por 2 h; o operador entra como um usuário temporário "suporte (nome)"; tudo vai para a auditoria
da empresa, que vê o que foi feito.

### 8.6 Assinatura das empresas

As regras do SGPC (`nuvem/lib/assinaturas.ts`, PR #44): Asaas da plataforma, webhook no domínio raiz com token conferido
em tempo constante, evento repetido ignorado pelo id, corpo estranho registrado (200), carência e depois só leitura.
**Só leitura conferido depois do login** (bug nº 14 do SGPC, PR #45): quem não entrou recebe 401 e não fica sabendo da
suspensão. Em só leitura: consultar e exportar funcionam; gravar volta 423 "assinatura em atraso: só consulta". Duas
exceções porque são dinheiro e obrigação fiscal já em andamento: **a baixa de boleto pelo banco continua entrando** e a
**NF-e em envio continua sendo acompanhada**. A fila do navegador e do celular hoje descarta o que recebe 4xx
(`web/shim.js:231`): o 423 entra junto com 401/408/429 como "espere e tente de novo", senão fotos e andamentos tirados
durante o atraso se perderiam. O webhook de empresa suspensa ou encerrando responde 200 e guarda o aviso.

### 8.7 Backups por empresa

O `backup-nuvem.js` de hoje, por empresa, cifrado com a chave da empresa. Ele é incremental (cada foto e arquivo vai uma
vez) e lê do destino o índice e a prova; por isso o porteiro entra como **o destino**: o processo da empresa grava, lê,
lista e apaga pela ligação com o porteiro, que força o prefixo `<slug>/` em todas as operações e fala com o R2/S3. O
processo da empresa nunca recebe a chave do balde (com ela daria para apagar os backups das outras). O porteiro roda um por vez durante a madrugada, acordando cada empresa.
Prova semanal, retenção 30 diários + 12 mensais, restauração numa pasta nova (`<slug>.r<data>`) e troca no registro, com a
pasta antiga guardada — como o SGPC (`nuvem/lib/backups.ts:162-191`). Diferença: lá o backup não é cifrado pelo programa
(depende do balde); aqui é.

### 8.8 LGPD e encerramento

A marcenaria é a controladora dos dados dos clientes dela; a plataforma é operadora (contrato/termo de uso). O
administrador exporta tudo (dados + arquivos, em zip) quando quiser. Encerrar: 30 dias em só leitura (para exportar) →
backup final → pasta apagada → 90 dias depois apaga os backups e a chave da empresa. O SGPC só tem isso no desenho.

## 9. Segurança: SGPC × Klistocch hoje × a fazer

| Item | SGPC | Klistocch hoje (PR #2) | A fazer |
|---|---|---|---|
| Empresa pelo endereço, sem padrão, 404 igual | ✓ | uma empresa por instalação | porteiro (8.3) |
| `X-Forwarded-Host` descartado | ✓ (lá o núcleo aceitava) | ✓ no Caddyfile | também no porteiro |
| Certificado só para empresa existente | ✓ `on_demand_tls` | domínio fixo | 8.3 |
| Separação de dados | banco e papel por empresa | — | pasta + `--permission` |
| Processo de uma empresa falando com o de outra | não se aplica (sem porta aberta no worker) | — | token por processo em todo pedido (8.1) |
| Ambiente do processo da empresa | `env: {}` no worker | — | ambiente limpo; chave pela entrada padrão (8.4) |
| Limite de memória por empresa | 768 MB por worker | — | 256 MB por processo |
| Erro de uma empresa não derruba as outras | parcial (não achamos `unhandledRejection` no principal) | — | 8.3 item 6 |
| Chave por empresa | HMAC da mestra | uma chave para tudo | chave aleatória por empresa, mestra trocável (8.4) |
| Cookie preso à empresa | sem `Domain`; `Secure` só com https | `Secure`, sem `Domain` | `__Host-` (8.4) |
| Limite de senhas | por worker, perdido ao fechar | por usuário e endereço, na memória | travas gravadas + soma entre empresas no porteiro |
| Corpo grande / envio parado | 413 / 408 / 503 | 413 / 408 | + total ao mesmo tempo |
| Só leitura depois do login | ✓ (PR #45) | — | 8.6 |
| Webhook repetido | ✓ `eventos_gateway` | parcela paga não volta | ids de evento 30 dias |
| Dois fatores | — | — | painel obrigatório; empresas opcional |
| Papéis no painel | — | — | 8.5 |
| Suporte vendo dados | não existe | — | só liberado pela empresa (8.5) |
| Backup cifrado pelo programa | — (depende do balde) | ✓ | por empresa, envio pelo porteiro |
| Restaurar sem apagar o atual | ✓ | ✓ | por empresa |
| Prova de backup | semanal | conferido a cada backup + prova semanal | o mesmo, por empresa |
| Exportar / apagar empresa | só no desenho | exportar | 8.8 |
| Celular perdido | — | chave única | por aparelho (8.4) |
| Gravação de dinheiro antes de responder | `gravarOp` (log antes) | 300 ms depois | diário (§7) |
| Repetição e versão | `X-Chave` 24 h, `X-Versao` | — | §7 |
| Recorte por perfil no servidor | `LER`/`vistaCol` (o vendedor ainda vê todos os títulos) | tudo para qualquer sessão | §6 |
| Exportar / importar | `/api/exportar` do núcleo | exporta tudo a qualquer sessão; importa até `notasFiscais` | recorte no exportar; importar sem as coleções do servidor (§6) |
| Pagamento do banco contado uma vez | eventos por id (assinaturas) | parcela paga não volta | um movimento por cobrança (R9) |

## 10. Testes (rodam no CI)

- **Isolamento** (`tools/teste-multiempresa.js`): sessão da empresa A no endereço da B → 401; cookie sem `__Host-` →
  ignorado; slug inválido, reservado ou desconhecido → mesma 404; `X-Forwarded-Host`/`X-Klistocch-Empresa` vindos de fora
  não mudam a empresa; processo da A tentando ler a pasta da B → `ERR_ACCESS_DENIED`; senha cifrada copiada da A para a B
  não abre; backup da A não abre com a chave da B; operador do painel sem liberação → nenhuma rota de dados; empresa em
  só leitura: grava → 423, sem login → 401, webhook de boleto → baixa entra, fila do navegador guarda o 423; queda de uma
  empresa não afeta pedidos da outra; processo de A chamando o socket de B sem o token de B → recusado; o ambiente do
  processo não tem a mestra nem a chave do balde; o backup de A não consegue gravar nem apagar fora de `a/` no balde.
- **Dinheiro** (`tools/teste-financeiro-completo.js`, um teste por regra, com o número dela): centavos (rateio de
  R$ 1.000,00 em 3), baixa parcial, juros/multa no fim de semana e feriado, estorno, mesma chave duas vezes = uma baixa,
  versão velha → 409, mês fechado (estorno sai com a data de hoje), recorrência gerada duas vezes = uma, situação do
  cliente no dia do limite, `PAYMENT_CONFIRMED` + `PAYMENT_RECEIVED` + verificação = um movimento, boleto de título
  renegociado pago → "valor a identificar", estorno do Asaas depois da transferência, OFX importado duas vezes, maquininha
  e fatura do cartão sem duplicar a DRE, migração (parcelas pagas viram movimentos "Antes do financeiro"; boleto ativo e
  `emitindo` continuam ligados; tela antiga salvando pagamentos), e **desligar o servidor à força logo depois da
  resposta**: a baixa está lá ao ligar.
- **Carga**: 50 empresas cadastradas, 10 abertas com uma tela cada → memória total e tempo de resposta.

**Bloco 2b (28/12/2026)**: testes no job `servidor` do `testes.yml`.
- `tools/teste-disco.js`: gravação com garantia no disco nos dois modos (normal e `--permission`, com `O_SYNC`).
- `tools/teste-empresa-processo.js`: o processo da empresa ligado como o porteiro liga (entrada padrão, `kl.sock` 0600,
  token em todo pedido, sem `ERR_ACCESS_DENIED`). Só Linux e macOS.
- `tools/teste-rotinas.js`: as regras de ocupado e de próxima tarefa, e o fuso da empresa pelo `TZ`; o fiscal continua em Brasília.
- `tools/teste-porteiro-processos.js`: 20 pedidos juntos ligam um processo só; fechar na parada e religar com token novo;
  agenda; três quedas viram manutenção; `reabrir()`; encerramento; permissão real entre pastas de empresas.
  Roda três vezes seguidas.
- `tools/teste-porteiro-avisos.js`: a fila de avisos guardados (entrega na ordem, uma por vez por empresa, limites,
  aviso adulterado ou de outra empresa vai para não-entregues, recusa guardada em não-entregues, uma origem não segura a outra).
  Roda três vezes seguidas.
- `tools/teste-porteiro-ligar.js`: variáveis erradas, chave que não abre, porta ocupada e limpeza de sobras.
- `tools/teste-porteiro-isolamento.js`: duas empresas de verdade e o porteiro: a empresa alfa não lê nem grava a beta;
  socket com o token errado dá 403; cookie e senha de uma empresa não valem na outra; empresa fechada abre no primeiro
  pedido.
  Roda duas vezes seguidas.

## 11. Fases e entregas (uma PR cada)

1. **Dinheiro seguro, uma empresa** — diário antes da memória para todas as gravações (§13.1), chave de operação e
   versão no `/api/op` (cabeçalhos `X-Op` e `X-Versao`, §13.2), auditoria, perfis com permissões e recorte de `/api/all`,
   `/api/changes` e `/api/export` (§13.6), `/api/import` sem as coleções do servidor, 423 como "espere" na fila, recarga da
   tela quando a versão do servidor muda (§13.7). Nenhuma coleção nova ainda: é a base que a fase 2 usa. Já vale para a
   marcenaria de hoje.
2. **Títulos, baixas e contas básicas** — coleções novas e as contas que a baixa exige (caixa, banco, Asaas, "Antes do
   financeiro", com saldo inicial); migração das parcelas e de `contasPagar` (ids mantidos, boleto ligado, pagos viram
   movimentos históricos); fornecedores; categorias com plano pronto; telas A receber/A pagar/baixa/estorno/cancelar/
   renegociar; rotinas do servidor (§13.4); migração conforme §13.5; R18–R20; boleto com encargos (D11). Tudo o que hoje lê
   `projetos.parcelas` muda junto: `cobranca.js` (emitir, verificar, liberar, webhook, `mudaParcela`), `financeiro.js`
   (`faturamento`, `das`, `precificacao`), o bloqueio de excluir projeto com boleto (`server.js:1030`, que passa a valer
   para projeto com qualquer título baixado: só arquivar), a aba Financeiro e o painel de pagamentos do projeto
   (`finPanelHTML`, `fluxoCaixa`, `contasHTML` passam a ler `titulos`/`movimentos`) e a demonstração. O cartão do projeto,
   `parcInfo`, `derive` e o Início continuam lendo o espelho `projetos.parcelas` (§13.3) e não mudam. Tela antiga ainda aberta que salve "Pagamentos" no formato velho: por 30 dias o servidor
   converte para a rota nova com as mesmas regras, em vez de recusar (a fila descartaria o 409). O app Android não muda
   (o celular não mexe em parcelas).
3. **Conciliação e cartões** — transferências, OFX, extrato do Asaas, maquininha, cartão da empresa, fechamento do mês.
4. **Relatórios** — fluxo realizado e previsto, resultado por projeto, DRE, atrasos por faixa, RT e comissões.
5. **Várias empresas** — porteiro, registro, processos com permissões, token e ambiente limpo, chave por empresa,
   `__Host-`, convites, aparelhos, cotas, tarefas agendadas pelo porteiro, backups com o porteiro como destino, painel
   **já com dois fatores e papéis** (sem cobrança). Pode andar em paralelo às fases 2–4 depois da 1.
6. **Assinatura e encerramento** — cobrança pela plataforma, carência e só leitura, exportação, encerramento, dois
   fatores para as empresas.
7. **Homologação** — os testes do §10 contra o servidor no ar, restauração de uma empresa de verdade, revisão
   independente de segurança antes da primeira empresa de fora.

A demonstração (`web/demo-shim.js`) e o `nuvem/LEIA-ME.md` mudam junto com cada fase.

## 12. Fora deste projeto

Pagar fornecedor por API do banco ou remessa CNAB, Open Finance, folha de pagamento, contabilidade (SPED), NFS-e,
crédito do cliente além do "valor a identificar" de R6 (adiantamento que sobra, abatimento automático), régua automática de cobrança, várias moedas, consolidado de um grupo de
empresas (D1).

## 13. Decisões fechadas de implementação (segunda revisão do Fable, 2026-11-02)

O que o Opus precisa saber para não ter de decidir sozinho. Onde §3–§8 e esta seção divergirem, vale esta seção.

### 13.1 Diário (fase 1)

- `aplicar(op, coll, id, data)` em `server.js:212` passa a: (1) montar a linha `{seq: db.seq + 1, op, coll, id, data, em}`;
  (2) `fs.writeSync` + `fs.fsyncSync` num descritor do `dados/diario.jsonl` que fica aberto; (3) só então mudar a memória,
  `db.seq += 1`, `log.push`, `agendarGravacao()`. Síncrono de propósito: `aplicar` tem dezenas de chamadores que não
  esperam promessa (`cobranca.js`, `notas.js`, `emissao-api.js`, `sefaz.js`, `financeiro.js`, webhook). Se a gravação no
  diário falhar, `aplicar` lança e a rota responde 503 "não consegui gravar"; a memória não muda.
- Corte: `gravarAgora` (`server.js:169`), depois do `rename` do `db.json` com `seq = N`, renomeia `diario.jsonl` →
  `diario.anterior.jsonl` (substituindo o anterior) e abre um novo. Ao ligar: lê `db.json`, depois `diario.anterior.jsonl`
  e `diario.jsonl` nessa ordem, aplicando só linhas com `seq > db.seq`, em ordem; linha quebrada no fim (queda no meio da
  escrita) é descartada com aviso; linha quebrada no meio para a leitura ali e avisa. `gravarSincrono` (saída) grava o
  `db.json` e apaga os dois diários.
- A recuperação do backup local (`ultimoBackupBom`, `server.js:127`) continua; o diário só se aplica se o `seq` dele for
  compatível (`> db.seq` e `< db.seq + 1000000`): depois de uma recuperação com salto de `seq`, os diários velhos são
  guardados em `backup/` e não aplicados.
- `log` (3000 ops em memória para `/api/changes`) não muda.

### 13.2 Chave de operação e versão (fase 1)

- `/api/op` aceita `X-Op: op<24 hex>` (opcional). Com chave repetida em `chavesOp` → responde o guardado, sem aplicar.
  As rotas `/api/fin/*` (fase 2) **exigem** a chave. Coleção `chavesOp` entra em `COLS` e em `SO_SERVIDOR`; nunca vai ao
  celular nem em `/api/all` (filtrada em `vista`, §13.6).
- `X-Versao: <n>` (opcional em `/api/op`; obrigatório em `/api/fin/*` que alteram título): compara com `doc.v`; diferente →
  409 `{erro:'versao', atual:<doc>, v}` (`v = 0` quando o documento foi apagado). Todo documento gravado por `aplicar`
  ganha `v = db.seq` da própria gravação (global e sempre crescente, como o `_v` do SGPC; com `atual.v + 1` um documento
  apagado e criado de novo voltaria a `v = 1` e uma tela velha passaria), inclusive os de hoje: clientes, projetos… A tela do financeiro usa; as outras telas ignoram o campo.
- `web/shim.js`: a fila gera a chave ao enfileirar (não ao enviar), guarda junto com o item, e manda `X-Op` em toda
  tentativa; 409 de versão em `/api/fin/*` é recusa definitiva com mensagem na tela (a tela recarrega o título), não reenvia.

### 13.3 Títulos, movimentos, sinais

- Ids: título da parcela = o id da parcela (`pc…`); se houver dois iguais no banco (5 bytes aleatórios), o segundo vira
  `pc…-<projetoId>`. Título da nota de compra = `nf<chave>-<i>` (o mesmo de hoje, `financeiro.js:15`; `contasDaNota`
  continua "não mexe no que existe"). Recorrência: `rc<id>-<AAAA-MM>`. DAS: `das-<AAAA-MM>`. RT: `rt<movimentoId>`.
  Movimento: `mv` + 8 bytes hex; movimento do banco: `mvb-<id da cobrança>` (é a chave de idempotência de R9, sem precisar
  de `chavesOp`). Tudo casa com `/^[A-Za-z0-9_-]{1,64}$/` (`server.js:1010`).
- `movimento.valor` é sempre **positivo**; o sinal vem do tipo: `recebimento` entra em `contaFinId`; `pagamento` sai;
  `transferencia` sai de `contaFinId` e entra em `contaDestinoId`; `estorno` aplica o inverso do movimento original (campo
  `estornoDe`); `ajuste` tem `sinal: 1|-1` e motivo obrigatório. Saldo da conta = `saldoInicial` + Σ entradas − Σ saídas,
  só de movimentos com `data >= saldoInicialEm`. A conta `historico` ("Antes do financeiro") não entra em saldo, fluxo nem
  conciliação; entra em resultado por projeto e DRE.
- Fórmulas (centavos, inteiros, arredondamento meio para cima = `Math.round`): `saldoTitulo = valor − pago`;
  `multa = DIN.pct(saldoTitulo, multaPct)`; `juros = DIN.pct(saldoTitulo, jurosMesPct × diasAtraso / 30)` — contas em
  inteiros (BigInt) com `prod/dinheiro.js` do SGPC portado como está para `servidor/dinheiro.js`, sem multiplicar números
  com vírgula antes de arredondar;
  `diasAtraso = max(0, dias(vencimentoEfetivo, dataDaBaixa))`. Rateio de parcelas: `base = floor(total / n)`, última
  parcela recebe `total − base × (n − 1)` (igual ao `pgGerar` de hoje, `web/partes/pagamentos-janela.js`).
- `status` é gravado pelo servidor a cada mudança: `cancelado` e `renegociado` são explícitos e finais; os outros três
  seguem R3. `pago` é recalculado como Σ `principal` dos movimentos não estornados do título.
- "Valor a identificar" (R6/D13): movimento `recebimento` com `tituloId: null`, `clienteId`, `pendente: true`. Resolver:
  **abater** = na mesma conta, um `estorno` do pendente (data de hoje) e um `recebimento` no título escolhido, os dois com a
  mesma `chave` e `grupo`; **devolver** = `pagamento` com `tituloId: null`, `clienteId`, `resolve: <id do pendente>`. O
  pendente ganha `resolvidoPor`. Alerta no Resumo enquanto houver pendente sem `resolvidoPor`.
- `projetos.parcelas` **fica como espelho derivado**, regravado pelo servidor sempre que um título `receber` do projeto
  muda: `[{id, tipo, valor (reais), vence, pagoEm (data do último movimento que quitou, ou null), cobranca}]`. Motivo: o
  cartão do projeto, o Início, o app Android (que já ignora parcelas) e a demonstração continuam funcionando sem mudar;
  a tela nova lê `titulos`. `/api/op` em `projetos` ignora `parcelas` vindo da tela (fora da janela de 30 dias de
  conversão, §11.2). Um só escritor evita divergência.
- Situação do cliente (R18): `GET /api/fin/situacao` devolve `{clienteId: {aberto, vencido, atraso, inadimplente, suspenso,
  motivo}}` para todos os clientes, calculado na hora (cache de 60 s na memória); `/api/all` inclui o mesmo objeto em
  `situacao`. Não é coleção: muda com o calendário, não só com gravações. A marca manual fica em `clientes.credito =
  {suspenso, motivo, limite, por, em}` (não está em `CAMPO_CLIENTE`, então não vai ao celular).
- Configuração do financeiro em `cfg.financeiro = { encargos: {multaPct: 2, jurosMesPct: 1}, inadimplencia: {tolerancia: 5,
  suspenderApos: 0}, regimeDas: 'competencia'|'caixa', rt: 'por_recebimento'|'ao_quitar', aprovacao: {ligada: false,
  acima: 0}, feriadosMunicipais: ['MM-DD'] }`, gravada por `POST /api/fin/config` (`fin.config`).

### 13.4 Rotinas do servidor (fase 2)

Uma função `rotinas.rodar(ctx, agora)` chamada ao ligar e a cada hora (e pelo porteiro, na fase 5, na hora que a empresa
pediu). Idempotente: rodar duas vezes no mesmo minuto não muda nada.

- Recorrências: para cada ativa, gera os títulos das competências de `max(inicio, ultimaGerada + 1)` até `mês atual + 1`
  (no máximo 12 por rodada), `vence = min(dia, último dia do mês)`, e grava `ultimaGerada`.
- DAS: se não existe `das-<mês anterior>`, cria com `estimado: true`; enquanto `estimado` e sem baixa,
  recalcula o valor a cada rodada; o escritório editar o valor põe `estimado: false`. Sem alíquota → aviso, sem título.
- RT (D6 = por recebimento): ao gravar um `recebimento` com `principal > 0` de título de projeto com `rt.pct`, cria
  `rt<movimentoId>` (`pagar`, fornecedor = arquiteto, `valor = round(principal × pct / 100)`, `vence = data + 30`). Estorno
  do recebimento: cancela o RT se sem baixa; senão só alerta.
- Verificação de boletos (`verificarAuto`, 3 h) e acompanhamento de NF-e continuam onde estão.

### 13.5 Migração (fase 2, roda uma vez ao ligar, antes de atender)

Ordem fixa, com `migracoes.financeiro = 2` em `cfg` ao terminar (não roda de novo). Antes de começar: cópia do `db.json` em
`backup/antes-financeiro-<data>.json` (como `/api/import` faz).

1. Contas padrão: `cf-caixa` (caixa), `cf-historico` (Antes do financeiro), `cf-asaas` se houver configuração do Asaas,
   `cf-sicredi` se houver do Sicredi. Categorias do plano pronto (abaixo). Fornecedores: um por CNPJ distinto das notas de
   compra (`notas[].emitente`), tipo `material`.
2. Para cada projeto, cada parcela → título `receber` (`origem: 'projeto'`, `competencia` = mês de `vence`, `categoriaId` =
   "Venda de móveis", `encargos` = padrão, `cobranca` copiada, `valor = round(valor × 100)`). Se `pagoEm`: movimento
   `recebimento` em `cf-historico`, `data = pagoEm`, `principal = valor`, `forma: 'nao_informada'`, e se `cobranca.status
   === 'paga'` com `liquido`, `tarifa = valor − round(liquido × 100)` e conta `cf-asaas`/`cf-sicredi` em vez de histórico
   (dinheiro de verdade que entrou lá). Parcela com `cobranca` `emitindo`/`aberta` fica aberta com a cobrança ligada.
3. Cada `contasPagar` → título `pagar` (`origem` mantida, `fornecedorId` pelo nome quando bater com um da etapa 1, senão
   fornecedor novo tipo `outro`; `categoriaId` pelo `categoria` de hoje; `confirmarVencimento` vira `aviso`). `pagoEm` →
   movimento `pagamento` em `cf-historico`. `recorrente: {cada:'mes'}` → uma `recorrencia` por `descricao` distinta, com
   `ultimaGerada` = maior competência já lançada daquela descrição. A coleção `contasPagar` é esvaziada e sai de `COLS` na
   fase seguinte (uma versão depois, para a tela antiga não quebrar).
4. `clientes.inadimplente/devido` → `clientes.credito = {suspenso: true, motivo: 'valor em aberto informado: R$ …'}`; os dois
   campos antigos são apagados.
5. Regrava o espelho `projetos.parcelas` de todos os projetos (§13.3) e soma `db.seq += 1000000` → telas e celulares
   recebem tudo de novo (`/api/changes` responde `full`).

Plano de categorias pronto (`categorias`): Receitas: Venda de móveis (receita_bruta), Serviços e montagem (receita_bruta),
Receitas financeiras (financeiras). Despesas: Chapas e madeira, Ferragens e acessórios, Fitas e acabamento (custo_material);
Marceneiro terceirizado, Frete e montagem (custo_terceiros); Reserva técnica / comissão (comissoes); Aluguel, Energia e água,
Internet e telefone, Contador, Software (despesas_fixas); Pró-labore, Salários e encargos (pessoal); Tarifas bancárias,
Juros e multas pagos (financeiras); DAS – Simples Nacional (impostos_lucro); Máquinas e ferramentas (investimento).

### 13.6 Recorte por perfil (fase 1)

- `acesso.js`: `papel` continua (`admin`/`escritorio`) e ganha `perfil`: `admin` (tudo), `financeiro`, `escritorio`
  (prontos) ou id de `cfg.perfis[]` `{id, nome, perms: [...]}`. Permissões: `fin.receber`, `fin.ver`, `fin.pagar`,
  `fin.estornar`, `fin.aprovar`, `fin.config`, `proj.custo`. Usuário existente com `papel: 'escritorio'` ganha
  `perfil: 'escritorio'` ao carregar. `sessao()` devolve `perms` resolvidas; `podeConfigurar` não muda.
- Uma função `vista(perms, coll, doc)` ao lado de `paraCampo` (`server.js:405`): devolve o documento recortado ou `null`.
  Aplicada em `/api/all`, `/api/changes` (sobre `log`, e `full` quando o perfil não vê a coleção de alguma op), `/api/export`
  e `GET` de documento. Sem `fin.ver`: `titulos` só `receber` e sem `obs`; `contasFin` só `{id, nome, tipo}`; `movimentos`
  só os de títulos `receber` (sem `pagamento`/`transferencia`); `extratos`, `fechamentos`, `fornecedores`, `recorrencias`,
  `chavesOp` → nada; `notas` sem `itens[].custo`/`valor` quando também não tem `proj.custo`.
- `/api/import` recusa qualquer coleção de `SO_SERVIDOR` com 400 e a lista do que foi ignorado.

### 13.7 Versão do servidor e telas abertas (fase 1)

`/api/ping` passa a devolver `versao: <número interno do pacote>`; `web/shim.js` guarda a versão da primeira resposta e,
quando mudar e a fila estiver vazia, recarrega a página (`location.reload()`), com aviso de 5 s se a fila não estiver
vazia. Isso encurta a janela de "tela antiga" da fase 2 para segundos, mas a conversão de 30 dias (§11.2) fica mesmo
assim, para o navegador que estava sem rede.

### 13.8 Porteiro: contrato com o processo da empresa (fase 5)

- Partida: `spawn(node, ['--permission', '--allow-fs-read=<programa>', '--allow-fs-read=<pasta>', '--allow-fs-write=<pasta>',
  '--max-old-space-size=256', 'servidor/server.js'], { env: {PATH, TZ, NODE_ENV: 'production', KLISTOCCH_NUVEM: '1',
  KLISTOCCH_PORTEIRO: '1', KLISTOCCH_DADOS: <pasta>, KLISTOCCH_INSTANCIA: <slug>}, stdio: ['pipe', 'pipe', 'pipe'] })`. Na
  entrada padrão, uma linha JSON: `{chave (base64, 32 bytes), token (hex, 32 bytes), dominios: [...], estado, modulos,
  cota}`; o processo lê com `fs.readSync(0)` até o `\n` **antes** de `segredo.protegerTudo` (`server.js:118`) e de abrir
  o `config.json`; `ambiente.js` aceita `KLISTOCCH_PORTEIRO=1` no lugar de `KLISTOCCH_CHAVE_MESTRA` e de `KLISTOCCH_DOMINIO`.
  Ouve em `<pasta>/kl.sock` (modo 0600) em vez de porta; escreve `{"pronto":true}` na saída padrão quando `listen` terminar.
- Todo pedido do porteiro leva `X-Klistocch-Porteiro: <token>`; o processo compara com `timingSafeEqual` e responde 403 a
  qualquer pedido sem ele (inclusive `/webhooks/asaas` e `/api/saude`). O porteiro apaga qualquer `X-Klistocch-*`,
  `X-Forwarded-*` e `X-Real-IP` que venham de fora antes de pôr os seus.
- Mudanças em processo aberto (**substituído pelo item a de "Como ficou"**: não há mais segunda linha na entrada):
  o processo aplica sem reiniciar. O processo escreve na saída padrão `{"proximaTarefa": "<ISO>"}` quando o cálculo das
  rotinas (§13.4) mudar e `{"ocupado": true|false}` quando entrar/sair de trabalho pendente; o porteiro só fecha a empresa
  com `ocupado: false` e 15 min sem pedido, e a acorda em `proximaTarefa`.
- Backup: `ctx.destino` do `backup-nuvem.js` (`gravar(chave, corpo, tamanho)`, `baixar(chave)`, `baixarArquivo(chave,
  arq)`, `apagar(chave)`, `backup-nuvem.js:85-112`) passa a ter uma terceira implementação, `destinoPorteiro`, que fala
  pelo socket do porteiro (`<plataforma>/porteiro.sock`, com o mesmo token); o porteiro recusa chave que não comece com
  `<slug>/` e repassa ao `destinoS3`/`destinoPasta` da plataforma.
- Em `nuvem/teste-local` o endereço é `http://localhost:8090`: o navegador aceita cookie `Secure`/`__Host-` em `localhost`,
  então o teste local continua funcionando; qualquer outro endereço sem https não entra (é o comportamento desejado).

**Como ficou (28/12/2026):**

- a) Mudança de módulo, domínio ou fuso fecha a empresa com calma (`reabrir()`, `processos.js`): para de entregar
  pedidos novos, espera os em andamento (até 30 s) e fecha. O próximo pedido abre com os dados novos. Não há segunda
  mensagem na entrada. Por isso a entrada tem só a primeira linha, e a empresa desliga quando a entrada padrão fecha.
  Ainda não há chamada de produção para `reabrir()`: até ela existir, a troca só vale quando a empresa fechar sozinha
  (15 min sem pedido e sem trabalho) ou reiniciar.
- b) Entrada: `chave`, `token`, `dominios`, `modulos` e `chaves` `{claude, transcricao}`. As chaves de IA só vão com o
  módulo `atendente`. Estado e cota entram nos blocos 3 e 7.
- c) Com `--permission` o Node recusa `fsync`: `servidor/disco.js` abre os arquivos com `O_SYNC`. A garantia da troca
  de nome depende do ext4 (limite conhecido).
- d) Avisos são guardados sem conferir o token na borda; quem confere é a empresa, na entrega. Uma fila por origem
  (Asaas, Focus, WhatsApp), com 200 avisos e 5 MB cada. O que a empresa recusar, ou passar de 3 dias depois de uma
  tentativa que falhou, vai para `nao-entregues/` por 30 dias, com um aviso no registro: pode ser pagamento ou estorno a
  conferir. Só os recusados têm teto (500 arquivos e 10 MB por empresa e origem); passou do teto, o recusado mais novo é
  apagado, com aviso. Depois de uma recusa 401, 403 ou 404, por 1 h os avisos daquele endereço vão direto para a empresa,
  e quem mandou vê a recusa de verdade e repete (se ainda há fila daquela origem, recebem 503, para não passar na frente). O recebimento tem teto próprio por origem (32 MB, 8 MB por endereço,
  30 s para o corpo) para não tomar o lugar dos envios das empresas.
- e) Backup na nuvem desligado no processo da empresa (`KLISTOCCH_BACKUP_DESTINO=nenhum`) até o bloco 5. Fica a cópia
  diária na pasta.
- f) `agenda.json` é só lembrança: sem ele, cada empresa acorda uma vez ao iniciar. Ao acordar por tarefa, no máximo
  duas empresas ao mesmo tempo.
- g) Empresa com a atendente ligada e aprovação pendente (até 7 dias) não fecha (`servidor/rotinas.js`).
- h) Medido no bloco 2b: abre em cerca de 0,4 s e usa cerca de 105 MB parada, acima da meta de 80 MB e abaixo do limite
  de 120 MB. Rever o tamanho da VPS perto de 30 empresas.
- i) A pasta nova da empresa precisa ser ligada uma vez antes de receber `usuarios.json`. O convite do bloco 3 grava
  com a empresa já ligada.
- j) O fuso de cada empresa vem do `TZ` do processo. A hora fiscal continua em Brasília (`servidor/fuso.js`).
- k) Antes de ir ao ar: definir o máximo de empresas abertas ao mesmo tempo (qualquer visita acorda uma empresa, a cerca
  de 105 MB cada) e ver se o Caddy pode aceitar `/webhooks/asaas` só dos endereços que o Asaas publicar.

### 13.9 O que o Opus deve confirmar antes de marcar pronto

- Nomes dos campos de encargos no Asaas (`fine`, `interest`, `discount`) e no Sicredi, em homologação (R7).
- Que `PAYMENT_CONFIRMED` do Asaas traz `paymentDate` (senão o movimento usa a data do evento) e quando `netValue` chega.
- Memória real por processo da empresa com permissões ligadas (meta: < 80 MB ocioso; se passar de 120 MB, revisar o limite
  de 256 e o tamanho da VPS: 10 empresas abertas ≈ 1,5 GB).
- Que `fs.fsyncSync` por gravação não passa de 5 ms no disco da VPS (medir no `tools/teste-financeiro-completo.js`).
- Com o contador: regra de dia não útil de cada guia de imposto da marcenaria (§13.11).

### 13.10 Correções da comparação com o SGPC (aprovadas pelo Felipe em 2026-11-09, D21–D23)

Valem sobre §3–§13.9 onde divergirem.

1. **Chave de operação na mesma linha do diário.** A linha do diário passa a ser um lote: `{seq, ops: [{op, coll, id, data},
   …], chave?, resposta?}`. `aplicarVarios(ops, {chave, resposta})` grava tudo num `fsync` só e aplica tudo ou nada; a chave
   vai para `chavesOp` dentro do mesmo lote. `aplicar(op, coll, id, data)` vira `aplicarVarios([…])`. Assim uma queda
   entre "gravou a baixa" e "gravou a chave" não existe, e a baixa (movimento + título + espelho do projeto + RT) custa um
   `fsync` em vez de quatro. Os ids dos movimentos criados por rota com chave são derivados da chave (`mv-<chave>-<n>`),
   então mesmo um reenvio fora da janela de 72 h não duplica.
2. **"Abater" valor a identificar** (§13.3) é um lote só (estorno do pendente + recebimento no título).
3. **Ids do banco**: ajuste de líquido `mvb-<id da cobrança>-aj`, estorno do banco `mvb-<id da cobrança>-e`. Aviso repetido
   não duplica.
4. **Pagamento do banco com data dentro de mês fechado** (R15 × R6/D13): entra com `data` = primeiro dia do primeiro mês
   aberto, guarda `dataBanco` (a data real) e gera aviso no Resumo. Data do banco no futuro → `data` = hoje, com aviso.
   Data anterior a `saldoInicialEm` da conta → recusado na conta e lançado como pendência.
5. **Pagamento em ambiente de homologação** (sandbox do Asaas/Sicredi) não gera movimento: só registra o evento (regra do SGPC).
6. **Estorno de movimento já conciliado com o extrato** é recusado: primeiro "desconciliar" (regra do SGPC).
7. **`/api/changes` filtra operação por operação** pelo perfil (como o SSE do SGPC): a operação que o perfil não vê é
   omitida; o documento que deixa de ser visível vai como `null` (apagar na tela). Nada de `full` por causa de uma coleção
   escondida (§13.6 corrigido).
8. **Ordem e recuperação**: num lote de baixa, o movimento vem antes do título. Ao ligar, depois de reaplicar o diário,
   `pago`, `status` e o espelho `projetos.parcelas` são recalculados dos movimentos (fonte da verdade).
9. **Nota de compra cancelada pelo fornecedor**: `cancelarContasDaNota` deixa de apagar. Cancela as não pagas com motivo
   "nota cancelada pelo fornecedor" e avisa se alguma já tem pagamento (bug de hoje: apaga).
10. **Conferências da nota de compra** antes de criar contas (do SGPC `FIN_CFOP_SEM_COBRANCA`/`finXmlConfere`): CFOP de
    remessa, retorno, devolução, industrialização, depósito ou comodato não gera conta; nota emitida pela própria empresa
    não gera conta; a soma das duplicatas precisa bater com o total da nota (senão cria uma conta só pelo total, com aviso).

### 13.11 Dia não útil: depois para tudo, com regra própria para impostos (D22, 2026-11-09)

- **Vencimento efetivo** (R7, R18) de qualquer título que cai em sábado, domingo ou feriado = **o próximo dia útil**. Juros,
  multa e atraso contam a partir do dia seguinte ao vencimento efetivo.
- **Impostos e encargos têm regra por guia**, porque a lei de cada um decide. Cada categoria do grupo `impostos_lucro` e
  `pessoal` ganha `diaNaoUtil: 'depois' | 'antes'`:
  - **DAS do Simples**: **depois** (sem expediente bancário no dia 20, paga no dia útil seguinte sem juros nem multa).
  - **DARF** (IRRF, PIS, COFINS, CSRF quando houver), **INSS/DCTFWeb** e **FGTS**: **antes** (antecipa para o dia útil anterior).
  - O título de imposto mostra o vencimento já ajustado e a regra usada. A confirmar com o contador (fica em §13.9).
- **Conciliação** (R17): a janela deixa de ser em dias corridos. O movimento casa com a linha do extrato se a data da linha
  estiver entre **o dia útil anterior** à data do movimento e **o 2º dia útil seguinte** a ela (cobre o boleto pago na sexta
  com feriado na segunda, que o banco credita na terça; e o imposto antecipado para o dia anterior).
- Feriados: nacionais fixos + Carnaval, Sexta-feira Santa e Corpus Christi pela Páscoa (R16), mais os municipais de
  `cfg.financeiro.feriadosMunicipais` (para Curitiba ou a cidade da marcenaria, cadastrados pelo escritório).

### 13.12 Escolhas da fase 1 aprovadas (D29, 2026-11-09)

O Opus fez estas escolhas na fase 1 (PR #6) onde o projeto não dizia; o Felipe aprovou como estão:

- **Importação** (`/api/import`): com coleções que só o servidor grava (`notasFiscais`, `chavesOp`, depois `titulos`,
  `movimentos`…) o pedido é recusado (400) com a lista. Com `?ignorar=1` importa o resto, pula essas coleções e devolve a
  lista do que ficou de fora.
- **Chave de operação do app Android antigo**: ele não manda cabeçalhos próprios, então a chave vai em `?xop=` na URL
  (vale o mesmo que `X-Op`).
- **Diário com linha quebrada no meio**: é pulada só quando a linha seguinte continua a sequência (era o pedaço de uma
  escrita que falhou e nunca foi confirmada). Se faltar um número, a leitura para ali, avisa e guarda os diários em
  `backup/` para conferência.
- **Versão da tela** (§13.7): hash de `web/index.html` + `web/shim.js` (12 caracteres), não o número do pacote; qualquer
  troca da tela servida faz as telas abertas recarregarem. A recarga espera a fila esvaziar e **não joga fora formulário
  aberto com alteração** (D29 item 9): mostra "Há uma versão nova; salve e clique para atualizar" e recarrega quando o
  formulário é salvo ou fechado (ou no clique).
- **Promover ou rebaixar** alguém (mudar papel ou perfil) derruba as sessões dela; ela entra de novo com as permissões novas.

Junto (D27–D28, mesma data): `/api/financeiro/*` exige `fin.ver` ou `proj.custo` (resumo: DAS estimado e preço sugerido) e
gravar `/api/financeiro/config` exige também `fin.config`; o custo do projeto (`projetos.custo`, com os itens do
SketchUp/OpenCutList e o multiplicador) e o `itens[].custo` das notas de compra só vão para quem tem `proj.custo`
(`vista`, em `/api/all`, `/api/changes` e `/api/export`); quem não tem grava o projeto sem tocar no custo gravado. A tela
esconde o botão "Custo", o quadro do DAS e os campos de margem e comissão para quem não pode.
