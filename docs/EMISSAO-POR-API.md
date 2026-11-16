# NF-e do projeto por provedor (API)

A NF-e do móvel sai **sempre** por um **provedor de emissão** (Focus NFe ou Nuvem Fiscal), para empresa de **qualquer UF**. Mesma decisão do SGPC (29/10): o provedor guarda o certificado A1, assina, fala com a SEFAZ do estado da empresa e cuida da contingência quando ela cai. O Klistocch continua montando a nota (padrões, conferências, numeração) e guarda o XML autorizado e o DANFE.

Escolha em **Configurações → Nota fiscal eletrônica → Modo de emissão**:

| Modo | Quando usar | O que configurar |
|---|---|---|
| **Focus NFe (API)** | padrão recomendado | token de homologação e token de produção (painel da Focus → Tokens). Empresa e certificado A1 cadastrados no painel da Focus. |
| **Nuvem Fiscal (API)** | alternativa (plano grátis com 1.000 documentos/mês) | Client ID e Client Secret do ambiente (sandbox para homologação). Empresa e certificado no console da Nuvem Fiscal. |

## Como a emissão funciona

1. O rascunho monta a nota pelas tabelas de **Impostos e operações** (seção abaixo): CFOP pelo destino, CSOSN e PIS/COFINS pela linha vigente, NCM por tipo de móvel, parcelas como duplicatas. Qualquer regra inválida bloqueia o rascunho e a emissão antes de chamar o provedor, com a tela onde corrigir.
2. O número é **reservado e gravado antes** de chamar o provedor. A nota recebe uma referência própria (`nf…`), enviada ao provedor; os dados enviados ficam guardados em `arquivos/nfe/<ref>-dados.json`.
3. Resposta:
   - **autorizada** → baixa e guarda o XML (`<ref>.xml`, obrigação de 5 anos) e o PDF do DANFE (`<ref>.pdf`);
   - **rejeitada pela SEFAZ** → mostra o código, o motivo e a dica; o número vai para a lista de "números sem nota" (Inutilizar);
   - **recusada pelo provedor antes da SEFAZ** (dado inválido) → mostra o campo; se nenhum outro número foi reservado depois, o mesmo número volta a ser o próximo (sem buraco);
   - **processando** → a nota fica "enviando" e o servidor consulta sozinho a cada minuto (por até 2 dias).
4. **Falha de conexão depois do envio**: o Klistocch consulta a referência antes de qualquer nova tentativa. "Enviar de novo" também consulta primeiro e só reenvia (mesma referência, mesmo número, mesmos dados) se o provedor não tiver a nota. Reenviar nunca gera duas notas.
5. Sem conexão, token recusado ou limite de pedidos: a nota fica "enviando" com a explicação; depois de resolver, "Enviar de novo".
6. Cancelamento (até 24 h), carta de correção (até 20) e inutilização vão pelo mesmo provedor da nota. Não dá para trocar o modo de emissão enquanto houver nota em envio.

### Empresa de qualquer UF

- A UF da empresa vem do cadastro da empresa (`config.fiscal.emitente.endereco.uf`, lida por `emissor.ufEmitente`); qualquer UF de `regras.UFS` é aceita. Sem UF gravada não há UF padrão: o cadastro recusa ("Escolha a UF da empresa.") e o rascunho bloqueia ("Informe a UF da empresa em Configurações → Empresa."). As notas da Receita (Distribuição DF-e) usam a UF da empresa quando nenhuma foi escolhida.
- O código IBGE da cidade da empresa precisa ter 7 números e começar com o código da UF (SP 35, PR 41…); o rascunho bloqueia sem ele. O `cUF` da nota (XML da Nuvem Fiscal) sai da UF; na Focus vão `uf_emitente` e `municipio_emitente`.
- CFOP "dentro do estado" (5xxx) vale quando o cliente está na mesma UF da empresa; fora dela, os de outra UF (6xxx), como antes.
- Os municípios da região de Curitiba (`MUNICIPIOS_PR`) só completam o IBGE de cliente do PR sem o código no cadastro; para as demais cidades, "Buscar CEP" no cadastro do cliente preenche.

### Só Simples Nacional

O sistema atende só empresas do **Simples Nacional** (CRT 1). Lucro Presumido e Lucro Real (CRT 3) e o sublimite excedido (CRT 2) são recusados ao gravar (`emissor.salvar`); um cadastro antigo com outro regime é lido como CRT 1 (`emissor.config`). Toda nota leva o texto do Simples nas informações complementares.

### Simples Nacional em 2027 (reforma tributária)

Portado do SGPC (`prod/fiscal_calc.js`, C2/D1/E2 do parecer; NT 2026.005), em `servidor/fiscal-regras.js` (`simples2027Nota`, `pisCofinsCst2027Item`, `emissaoSimples2027`, `FOCUS_TEM_CAMPOS_SIMPLES_2027`) e chamado no rascunho (`emissor.rascunho`). Vale para nota com data de **01/01/2027 em diante**; até 31/12/2026 nada muda.

- **CST do PIS/COFINS**: o PIS e a COFINS acabam em 2027, mas o provedor ainda pede o CST no item. O 49 deixa de ir sozinho. Vale o código próprio da operação (`operacoes.<id>.pisCofinsCst2027`, com a fonte de 5 a 300 letras e um início opcional) e, sem ele, o padrão geral (`config.fiscal.pisCofinsCst2027`). Códigos aceitos: 04, 05, 06, 07, 08, 09, 49 e 99 (o 49 e o 99 vão com base e valor zerados; os outros, só com o código). Sem nenhum dos dois, a nota não sai.
- **Produção travada**: enquanto o provedor não recebe os campos novos do Simples (tipo de regime do IBS/CBS, `cAtivSN` e o IBS/CBS do Simples por item), a nota do Simples de 2027 em produção fica bloqueada. Homologação só avisa. O administrador pode liberar, com justificativa de 10 a 500 letras (`config.fiscal.simples2027Liberacao`; quem e quando o servidor anota). A nota emitida assim guarda a liberação usada (`simples2027Liberacao` no registro da nota). O bloqueio sai sozinho quando `FOCUS_TEM_CAMPOS_SIMPLES_2027` passar a `true`, no dia em que o sistema enviar os campos novos.
- **Ainda não portado** (o provedor não recebe): o grupo `gTribSN` (IBS e CBS do Simples por item), o `cAtivSN` (atividade do item, Anexo II) e a opção pelo regime regular do IBS/CBS. Entram quando a Focus tiver os campos.
- Tela: Configurações → Nota fiscal eletrônica, quadro "Simples Nacional em 2027" (padrão e liberação) e aba PIS/COFINS de cada operação (código próprio). Testes: `tools/teste-fiscal-regras.js` (regras e rascunho com o relógio em 2027) e `tools/teste-ficha-tela.js` (tela).

### Modo "Direto na SEFAZ": retirado

Decisão do Felipe (10/11/2026): tudo passa pelo provedor. O modo `sefaz` não é mais aceito ao gravar (422) e a configuração antiga com ele (ou só com certificado) vira "escolha o provedor"; o rascunho pede a Focus ou a Nuvem Fiscal. O certificado A1 da emissão saiu da tela (fica com o provedor); o das **notas de compra** (Distribuição DF-e, `servidor/sefaz.js`) continua como estava.

Notas antigas emitidas direto na SEFAZ:
- **autorizada**: ao cancelar ou corrigir, com a **Focus** escolhida, o Klistocch importa o XML autorizado guardado (`POST /v2/nfe/importacao`, referência = a própria chave) e faz o evento pela Focus; a nota passa a ser da Focus. Com a Nuvem Fiscal não há importação: a mensagem diz para usar a Focus ou o portal da SEFAZ.
- **em envio sem resposta**: não há mais como consultá-la; consultar ou emitir de novo no projeto explica o que fazer (ver a chave no portal da NF-e; se autorizada, "Importar XML autorizado"; se não, inutilizar o número com o contador).

## Impostos e operações

Marcenaria optante pelo **Simples Nacional**, emitente em qualquer UF. As regras ficam em `servidor/fiscal-regras.js` (puro, testado em `tools/teste-fiscal-regras.js`), adaptadas do SGPC (`prod/fiscal_calc.js` e `prod/local/fiscal_srv.js`) só com o que vale para o Simples. Tudo em **Configurações → Nota fiscal eletrônica**; cada nota mostra o CFOP escolhido, o porquê e a conta ("Como o CFOP e os impostos foram calculados").

**Tabela de impostos** (`config.fiscal.linhas`): cada linha tem vigência (início e fim; fim em branco = sem fim), vale para uma operação ou qualquer uma, uma UF do cliente ou qualquer uma, e um tipo de cliente (consumidor final, contribuinte que revende/industrializa, ou qualquer). Diz:

| Campo | Aceito | Observação |
|---|---|---|
| CSOSN do ICMS | **102** (padrão), **101** (com crédito), 103, 300, 400 | 101 exige a alíquota do crédito (%, maior que 0 e menor que 100; acima de 10% a nota avisa "confira com o contador") e só vale para cliente que revende ou industrializa (consumidor final é bloqueado). |
| CST de PIS/COFINS | **49** (padrão), 99, 07, 08 | No Simples vão com base e valor zerados (estão no DAS). |
| IPI | não vai na nota | NCM 9403 tem IPI 0 e, no Simples, ele fica no DAS. |

Em cada nota vale a linha **mais específica** vigente na data (operação > UF > tipo de cliente); entre iguais, a de início mais recente. Duas linhas para as mesmas vendas com vigências que se cruzam são **erro** (fecha-se uma antes de abrir a outra). Sem linha vigente, a nota não sai.

**Operações fiscais** (`config.fiscal.operacoes`, com id próprio e uma padrão): natureza da operação e três CFOP. O CFOP sai do cadastro do cliente:

| Cliente | CFOP (operação padrão) | idDest |
|---|---|---|
| na mesma UF da empresa | 5101 | 1 |
| outra UF, com inscrição estadual (indIEDest 1) | 6101 | 2 |
| outra UF, isento (2) ou não contribuinte (9) | 6107 | 2 |

O escritório pode criar outras (ex.: "Venda com montagem") e escolher na nota. Todo CFOP que vai na nota (da operação ou digitado à mão) precisa:
- estar na **lista de venda** `CFOP_VENDA` de `fiscal-regras.js` (5101, 5102, 5103, 5104, 5116, 5117, 6101, 6102, 6103, 6104, 6107, 6108, 6116, 6117; o contador ajusta a lista ali);
- começar com 5 (mesma UF da empresa) ou 6 (outra UF);
- combinar com o cliente: 6107/6108 são recusados para contribuinte (indIEDest 1, a mensagem diz para usar 6101/6102); 6101/6102 para outra UF são recusados para isento (2) ou não contribuinte (9) (a mensagem diz 6107/6108).

**DIFAL: não entra.** O Simples está dispensado do diferencial de alíquota como remetente (STF, ADI 5464). A alíquota interestadual (4/7/12%) só aparece na explicação. **IBS/CBS**: o Simples não informa em 2026; em 2027 entraria por item (comentado em `fiscal-regras.js` e em `emissor.dadosNfe`).

**CSOSN 101**: `pCredSN`/`vCredICMSSN` no XML (grupo ICMSSN101), `icms_aliquota_credito_simples`/`icms_valor_credito_simples` na Focus, os campos do leiaute na Nuvem Fiscal (o corpo é o XML convertido). O texto obrigatório vai nas informações complementares: "Permite o aproveitamento do credito de ICMS no valor de R$ …; correspondente a aliquota de …%, nos termos do art. 23 da LC 123/2006."

**Informações complementares** (`infCpl`, até 5000 caracteres no leiaute): os textos **obrigatórios vêm primeiro** (o do crédito, no 101, e o do Simples: "Documento emitido por ME ou EPP optante pelo Simples Nacional. Nao gera direito a credito fiscal de IPI."), e o texto livre do escritório fica com o que sobra (o texto do Simples que já estiver nele não se repete). Se não couber, o rascunho bloqueia com "Encurte as informações complementares em N caracteres"; nada é cortado, e nenhuma nota sai sem o texto obrigatório.

**Conferência antes do número** (Nuvem Fiscal, cujo corpo é o XML do Klistocch): o rascunho monta um XML de ensaio com o mesmo cálculo; qualquer recusa do gerador vira problema do rascunho, antes de reservar o número.

**Cliente** (Clientes → editar → Dados para a nota fiscal): indicador de IE (automático, contribuinte, isento, não contribuinte), número da IE (obrigatório para contribuinte), "compra para revender ou industrializar" (indFinal 0) e o código IBGE da cidade ("Buscar CEP" preenche pelo ViaCEP; o código precisa ser da UF do cliente). CPF e CNPJ conferidos pelos dígitos, inclusive o **CNPJ alfanumérico** (07/2026: cada caractere vale o código ASCII − 48).

**Itens, desconto e frete**: a nota pode ter vários itens (cozinha, dormitório…). Desconto e frete da nota são rateados em centavos pelo valor de cada item, pelos **maiores restos** (os centavos que sobram vão para os itens com a maior fração; empate, o mais para o fim), e a soma é conferida com o total. Ex.: R$ 1.000,00 em 333,33/333,33/333,34 com desconto R$ 10,00 → 3,33/3,33/3,34; 990 itens de R$ 0,01 com desconto R$ 0,05 → 1 centavo em 5 itens, nenhum negativo. Com frete, `modFrete` 0.

**Impostos gravados** em `notasFiscais[...].impostos` por item: ICMS destacado (0), crédito do 101, PIS/COFINS (0) e o **DAS estimado** = valor do item × alíquota efetiva do mês (`financeiro.das`). Base para o resultado por projeto; o financeiro não muda.

**Migração**: instalação que já emitia ganha, ao ligar o servidor, a linha "Venda de móveis" (CSOSN 102, PIS/COFINS 49, sem fim) e a operação padrão com o CFOP que já usava (5101/6101/6107). A nota de hoje (5101/102/49, PR, consumidor final) sai byte a byte igual (`tools/fixtures/nota-hoje*`).

**Focus NFe, extras**:
- *Aviso (webhook)*: gatilho do evento NF-e para `https://<endereço>/webhooks/focus` com o cabeçalho `X-Focus-Webhook` (ou `Authorization`) igual ao segredo de Configurações (32+ caracteres, comparado em tempo constante). O aviso só dispara uma consulta da nota; nunca reenvia. Resposta 200 `{"ok":true}` a todo aviso autenticado, sempre igual (não revela se a nota existe); segredo errado 401; sem segredo cadastrado 404. Só serve com endereço público (nuvem); sem ele, a consulta a cada minuto continua.
- *403 "CNPJ do emitente não autorizado"*: mensagem dizendo para conferir o CNPJ em Configurações e a conta do token; a nota fica em envio com o mesmo número.
- *Importação de XML* (`POST /v2/nfe/importacao`): na nota do projeto, "Importar XML autorizado" traz uma NF-e emitida em outro sistema (mesmo CNPJ e ambiente) para cancelar ou corrigir por aqui. O número importado conta como usado. Só o administrador importa (no computador do servidor; na nuvem, usuário administrador), como em `/api/fiscal/config`.

### Ficha por operação (F5)

Portada do SGPC (PR #125: `FISCAL.checklistOperacao`, `FISCAL.validarTabela`, `fisCfgConfere` e a pasta por operação de `tela_fiscal.js`) e adaptada ao Simples Nacional. Em **Configurações → Nota fiscal eletrônica → Operações fiscais e impostos**, cada operação é uma **pasta**:

- **Dados**: nome, natureza da operação (vai na nota), os três CFOP (dentro do estado, outra UF contribuinte, outra UF não contribuinte) e uma **observação** de até 500 letras (para o escritório e o contador; não vai na nota).
- **Sinal** (verde, amarelo, vermelho) e a lista **"O que falta para emitir"**, de `checklistOperacao(cfg, operacao, hoje)` em `fiscal-regras.js` sobre o que está **salvo**:
  - *vermelho* (a nota da operação não sai; o rascunho bloqueia com essas faltas): nenhuma regra de ICMS (CSOSN) valendo hoje para a operação; CSOSN 101 sem a alíquota do crédito (ou outro erro da regra); CFOP fora da lista `CFOP_VENDA` ou que não combina (5xxx/6xxx, contribuinte/não contribuinte); regras da pasta com vigências que se cruzam.
  - *amarelo* (emite, mas confira): regra que vence em até 30 dias sem a seguinte (a seguinte é qualquer regra da pasta ou herdada que cubra as mesmas vendas e já valha no dia seguinte ao fim; herdada vencendo não avisa quando a pasta tem regra própria valendo hoje que cubra as mesmas vendas); PIS/COFINS em branco (a nota usa 49); regras que valem só para algumas UF ou tipos de cliente (não avisa quando, juntas, as de qualquer UF cobrem consumidor e contribuinte); nenhuma operação marcada como padrão; alíquota do crédito acima de 10%; **pasta que não é a padrão e se apoia só nas herdadas** (D32: "Esta operação usa as regras gerais; confira se valem para ela e copie para a pasta").
  - *informação* (não muda a cor): a operação **padrão** usa regra herdada (fica verde: é a nota de hoje); IBS/CBS a partir de 2027.
- **Abas**: **ICMS** (CSOSN e crédito do 101, vigência, UF e tipo de cliente de cada regra; "Nova regra" cria a regra dentro da pasta), **PIS/COFINS** (CST 49, 99, 07 ou 08 de cada regra; em branco = 49) e **IBS/CBS** (só texto: o Simples não informa em 2026).
- **Regras herdadas**: as linhas de antes da F5, sem operação (`operacaoId: '*'`), como a linha padrão migrada 102/49. Continuam valendo para todas as operações (a nota de hoje sai igual) e aparecem em cada pasta com **"Copiar para esta operação"** e **"Copiar todas"**: a cópia vira regra própria da pasta (id novo), mais específica que a herdada. Na seção "Regras herdadas" dá para mudar a vigência, o CSOSN e o PIS/COFINS delas ou tirá-las; a UF e o tipo de cliente ficam travados.
- **Duplicar operação** (copia as regras próprias com ids novos), **Remover operação** (só sem regras próprias; o servidor recusa remover operação que ainda tem regra) e **Marcar como padrão**.

**Conferência ao gravar** (`validarTabela(cfg, antes)`, chamada por `emissor.salvar`, único caminho que grava operações e regras em `config.fiscal`): a rota `POST /api/fiscal/config` responde **422** `{ erro: 'config', mensagem }` com a primeira mensagem e não grava nada quando: regra **nova** (id que não existia) vem sem operação; regra que era de uma operação chega sem operação (`'*'` ou vazio: própria não vira herdada); herdada chega com outra UF ou outro tipo de cliente (id reciclado); um item da lista de operações ou de regras não é um registro (nulo, texto, número); observação passa de 500 letras (quebra de linha CRLF conta uma; ou não é texto); uma regra aponta para operação removida; e os erros de antes (vigências que se cruzam, CSOSN/CST fora da lista, 101 sem alíquota, CFOP, uma operação padrão). Na **primeira gravação** da tabela (nada gravado ainda: instalação nova ou restaurada) a tabela entra como veio, como no SGPC.

**Rascunho da nota**: mostra a operação escolhida, o sinal e a observação dela; com sinal vermelho as faltas entram em "Antes de emitir" (a falta que repete um erro da tabela ou da operação aparece uma vez só, com o caminho e a aba) e a emissão é recusada (422) antes de reservar número.

**Diferenças em relação ao SGPC**: no Klistocch uma regra leva o CSOSN e o CST do PIS/COFINS juntos (no SGPC é uma regra por tributo), então as abas são vistas da mesma regra; só o ICMS é obrigatório; IBS/CBS é informativo. Não foram portados (regime normal e bebidas): CST 51 com diferimento, desoneração, crédito presumido/cBenef, ICMS-ST, DIFAL na nota, IS, IPI, GTIN/CEST por embalagem e devoluções; o comentário da ficha em `fiscal-regras.js` diz onde entrariam se a empresa saísse do Simples.

**O que o contador confere em cada pasta**:
1. natureza da operação e os três CFOP (estão na lista de venda e combinam com o tipo de cliente);
2. o CSOSN de cada regra (102 padrão; 101 só para quem revende ou industrializa, com a alíquota do crédito da faixa atual do Simples; 103, 300 e 400 só se for o caso);
3. o CST do PIS/COFINS (49 padrão do Simples);
4. as vigências: a regra que vence tem a seguinte cadastrada (sinal amarelo avisa 30 dias antes);
5. se as regras herdadas devem ser copiadas para cada operação (recomendado: deixa a pasta completa) ou continuar valendo para todas;
6. a observação da pasta (o que ele combinou com o escritório para aquela operação).

### Pendências do contador (não bloqueiam)

Os padrões continuam 5101/102/49 até alguém mudar a tabela. Confirmar com o contador:
- CFOP **6101/6107** para venda a outra UF (e se a marcenaria vende para fora do seu estado);
- se a marcenaria usa **CSOSN 101** (e a alíquota do crédito pela faixa do Simples, que muda com a receita);
- o **NCM por tipo de móvel** (9403.40.00 cozinha, 9403.50.00 dormitório, 9403.60.00 demais);
- cliente **isento de IE (indIEDest 2) que compra para revender ou industrializar**, em outra UF: hoje vira CFOP **6107** e **indFinal 0** (o programa trata o isento como não contribuinte no CFOP, mas respeita a marcação de revenda no indFinal). Confirmar se o contador quer 6107/indFinal 0, 6107/indFinal 1 ou 6101/6102;
- a lista de **CFOP de venda aceitos** (`CFOP_VENDA` em `fiscal-regras.js`): se a marcenaria usa outro (ex.: entrega futura 5116/5117 já está), acrescentar ali.

## A confirmar na homologação (antes de produção)

Conferido nos testes contra provedores simulados que seguem a documentação. A documentação pública deixou em aberto:

- **Focus NFe**: os dados do emitente vão junto (razão social, IE, endereço) e precisam bater com o cadastro da empresa no painel da Focus; nome da lista de pagamento na NF-e (`formas_pagamento`, como na NFC-e), campos das duplicatas (`duplicatas`, `numero_fatura`…), campos de PIS/COFINS zerados para CST 49 (`pis_base_calculo`, `pis_aliquota_porcentual`, `pis_valor`), e o endereço dos arquivos (`caminho_xml_nota_fiscal` vem sem o host; o Klistocch usa o host da API). A Focus numera sozinha por padrão; o Klistocch manda o próprio número e série: não emita pelo painel da Focus.
- **Nuvem Fiscal**: formato do corpo de erro e o que acontece ao repetir a mesma `referencia` (o Klistocch consulta por referência antes de reenviar). O corpo da nota é o XML do próprio Klistocch (conferido contra o XSD da SEFAZ) convertido para JSON com os tipos do leiaute da Nuvem Fiscal.
- **Focus NFe, novos campos**: `icms_aliquota_credito_simples`/`icms_valor_credito_simples` (101), `inscricao_estadual_destinatario`, `valor_desconto`/`valor_frete` por item, o corpo da importação (XML puro com `Content-Type: application/xml`) e o nome do cabeçalho do gatilho (o Klistocch aceita `X-Focus-Webhook` ou `Authorization`).
- **Contador**: ver "Pendências do contador" acima; prazo de cancelamento no estado da empresa.

Roteiro sugerido em homologação: emitir uma nota com parcelas, baixar DANFE e XML, carta de correção, cancelar, emitir com NCM errado (rejeição), inutilizar o número pulado.

## Arquivos

- `servidor/emissor.js` — rascunho, padrões, numeração, conferências, UF da empresa e as notas antigas do modo direto (levadas para a Focus).
- `servidor/emissao-api.js` — emissão pelo provedor (referência, consulta antes de reenviar, acompanhamento, XML/PDF).
- `servidor/provedor-focus.js`, `servidor/provedor-nuvemfiscal.js` — os adaptadores; `servidor/provedor-http.js` — pedidos HTTPS e erros.
- `servidor/fiscal-regras.js` — impostos do Simples, operações, CFOP, documentos, rateio, impostos gravados.
- `tools/teste-emissao-api.js` — testes com Focus e Nuvem Fiscal simuladas (roda no CI).
- `tools/teste-fiscal-regras.js` — regras fiscais e regressão da nota de hoje (XSD 4.00). O antigo `tools/teste-nfe.js` (SEFAZ simulada do modo direto) saiu junto com o modo; `tools/teste-emissao-api.js` cobre a empresa de SP e as notas antigas.
