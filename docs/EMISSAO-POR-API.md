# NF-e do projeto por provedor (API)

Desde esta versão a NF-e do móvel sai, por padrão, por um **provedor de emissão** em vez de o Klistocch falar direto com a SEFAZ. Mesma decisão do SGPC (29/10): o provedor guarda o certificado A1, assina, fala com a SEFAZ do Paraná e cuida da contingência quando ela cai. O Klistocch continua montando a nota (padrões, conferências, numeração) e guarda o XML autorizado e o DANFE.

Escolha em **Configurações → Nota fiscal eletrônica → Modo de emissão**:

| Modo | Quando usar | O que configurar |
|---|---|---|
| **Focus NFe (API)** | padrão recomendado | token de homologação e token de produção (painel da Focus → Tokens). Empresa e certificado A1 cadastrados no painel da Focus. |
| **Nuvem Fiscal (API)** | alternativa (plano grátis com 1.000 documentos/mês) | Client ID e Client Secret do ambiente (sandbox para homologação). Empresa e certificado no console da Nuvem Fiscal. |
| **Direto na SEFAZ** | só se o contador pedir; instalações antigas que já emitiam assim continuam neste modo | certificado A1 cadastrado no Klistocch |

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

## Impostos e operações

Marcenaria optante pelo **Simples Nacional**, emitente no Paraná. As regras ficam em `servidor/fiscal-regras.js` (puro, testado em `tools/teste-fiscal-regras.js`), adaptadas do SGPC (`prod/fiscal_calc.js` e `prod/local/fiscal_srv.js`) só com o que vale para o Simples. Tudo em **Configurações → Nota fiscal eletrônica**; cada nota mostra o CFOP escolhido, o porquê e a conta ("Como o CFOP e os impostos foram calculados").

**Tabela de impostos** (`config.fiscal.linhas`): cada linha tem vigência (início e fim; fim em branco = sem fim), vale para uma operação ou qualquer uma, uma UF do cliente ou qualquer uma, e um tipo de cliente (consumidor final, contribuinte que revende/industrializa, ou qualquer). Diz:

| Campo | Aceito | Observação |
|---|---|---|
| CSOSN do ICMS | **102** (padrão), **101** (com crédito), 103, 300, 400 | 101 exige a alíquota do crédito (%, maior que 0 e menor que 100; acima de 10% a nota avisa "confira com o contador") e só vale para cliente que revende ou industrializa (consumidor final é bloqueado). |
| CST de PIS/COFINS | **49** (padrão), 99, 07, 08 | No Simples vão sem base nem valor (estão no DAS). |
| IPI | não vai na nota | NCM 9403 tem IPI 0 e, no Simples, ele fica no DAS. |

Em cada nota vale a linha **mais específica** vigente na data (operação > UF > tipo de cliente); entre iguais, a de início mais recente. Duas linhas para as mesmas vendas com vigências que se cruzam são **erro** (fecha-se uma antes de abrir a outra). Sem linha vigente, a nota não sai.

**Operações fiscais** (`config.fiscal.operacoes`, com id próprio e uma padrão): natureza da operação e três CFOP. O CFOP sai do cadastro do cliente:

| Cliente | CFOP (operação padrão) | idDest |
|---|---|---|
| no PR | 5101 | 1 |
| outra UF, com inscrição estadual (indIEDest 1) | 6101 | 2 |
| outra UF, isento (2) ou não contribuinte (9) | 6107 | 2 |

O escritório pode criar outras (ex.: "Venda com montagem") e escolher na nota. Todo CFOP que vai na nota (da operação ou digitado à mão) precisa:
- estar na **lista de venda** `CFOP_VENDA` de `fiscal-regras.js` (5101, 5102, 5103, 5104, 5116, 5117, 6101, 6102, 6103, 6104, 6107, 6108, 6116, 6117; o contador ajusta a lista ali);
- começar com 5 (PR) ou 6 (outra UF);
- combinar com o cliente: 6107/6108 são recusados para contribuinte (indIEDest 1, a mensagem diz para usar 6101/6102); 6101/6102 para outra UF são recusados para isento (2) ou não contribuinte (9) (a mensagem diz 6107/6108).

**DIFAL: não entra.** O Simples está dispensado do diferencial de alíquota como remetente (STF, ADI 5464). A alíquota interestadual (4/7/12%) só aparece na explicação. **IBS/CBS**: o Simples não informa em 2026; em 2027 entraria por item (comentado em `fiscal-regras.js` e em `emissor.dadosNfe`).

**CSOSN 101**: `pCredSN`/`vCredICMSSN` no XML (grupo ICMSSN101), `icms_aliquota_credito_simples`/`icms_valor_credito_simples` na Focus, os campos do leiaute na Nuvem Fiscal (o corpo é o XML convertido). O texto obrigatório vai nas informações complementares: "Permite o aproveitamento do credito de ICMS no valor de R$ …; correspondente a aliquota de …%, nos termos do art. 23 da LC 123/2006."

**Informações complementares** (`infCpl`, até 5000 caracteres no leiaute): os textos **obrigatórios vêm primeiro** (o do crédito, no 101, e o do Simples: "Documento emitido por ME ou EPP optante pelo Simples Nacional. Nao gera direito a credito fiscal de IPI."), e o texto livre do escritório fica com o que sobra (o texto do Simples que já estiver nele não se repete). Se não couber, o rascunho bloqueia com "Encurte as informações complementares em N caracteres"; nada é cortado, e nenhuma nota sai sem o texto obrigatório.

**Conferência antes do número** (emissão direta na SEFAZ): o rascunho monta um XML de ensaio com o mesmo cálculo; qualquer recusa do gerador vira problema do rascunho, antes de reservar o número.

**Cliente** (Clientes → editar → Dados para a nota fiscal): indicador de IE (automático, contribuinte, isento, não contribuinte), número da IE (obrigatório para contribuinte), "compra para revender ou industrializar" (indFinal 0) e o código IBGE da cidade ("Buscar CEP" preenche pelo ViaCEP; o código precisa ser da UF do cliente). CPF e CNPJ conferidos pelos dígitos, inclusive o **CNPJ alfanumérico** (07/2026: cada caractere vale o código ASCII − 48).

**Itens, desconto e frete**: a nota pode ter vários itens (cozinha, dormitório…). Desconto e frete da nota são rateados em centavos pelo valor de cada item, pelos **maiores restos** (os centavos que sobram vão para os itens com a maior fração; empate, o mais para o fim), e a soma é conferida com o total. Ex.: R$ 1.000,00 em 333,33/333,33/333,34 com desconto R$ 10,00 → 3,33/3,33/3,34; 990 itens de R$ 0,01 com desconto R$ 0,05 → 1 centavo em 5 itens, nenhum negativo. Com frete, `modFrete` 0.

**Impostos gravados** em `notasFiscais[...].impostos` por item: ICMS destacado (0), crédito do 101, PIS/COFINS (0) e o **DAS estimado** = valor do item × alíquota efetiva do mês (`financeiro.das`). Base para o resultado por projeto; o financeiro não muda.

**Migração**: instalação que já emitia ganha, ao ligar o servidor, a linha "Venda de móveis" (CSOSN 102, PIS/COFINS 49, sem fim) e a operação padrão com o CFOP que já usava (5101/6101/6107). A nota de hoje (5101/102/49, PR, consumidor final) sai byte a byte igual (`tools/fixtures/nota-hoje*`).

**Focus NFe, extras**:
- *Aviso (webhook)*: gatilho do evento NF-e para `https://<endereço>/webhooks/focus` com o cabeçalho `X-Focus-Webhook` (ou `Authorization`) igual ao segredo de Configurações (32+ caracteres, comparado em tempo constante). O aviso só dispara uma consulta da nota; nunca reenvia. Resposta 200 `{"ok":true}` a todo aviso autenticado, sempre igual (não revela se a nota existe); segredo errado 401; sem segredo cadastrado 404. Só serve com endereço público (nuvem); sem ele, a consulta a cada minuto continua.
- *403 "CNPJ do emitente não autorizado"*: mensagem dizendo para conferir o CNPJ em Configurações e a conta do token; a nota fica em envio com o mesmo número.
- *Importação de XML* (`POST /v2/nfe/importacao`): na nota do projeto, "Importar XML autorizado" traz uma NF-e emitida em outro sistema (mesmo CNPJ e ambiente) para cancelar ou corrigir por aqui. O número importado conta como usado. Só o administrador importa (no computador do servidor; na nuvem, usuário administrador), como em `/api/fiscal/config`.

### Pendências do contador (não bloqueiam)

Os padrões continuam 5101/102/49 até alguém mudar a tabela. Confirmar com o contador:
- CFOP **6101/6107** para venda a outra UF (e se a marcenaria vende para fora do PR);
- se a marcenaria usa **CSOSN 101** (e a alíquota do crédito pela faixa do Simples, que muda com a receita);
- o **NCM por tipo de móvel** (9403.40.00 cozinha, 9403.50.00 dormitório, 9403.60.00 demais);
- cliente **isento de IE (indIEDest 2) que compra para revender ou industrializar**, em outra UF: hoje vira CFOP **6107** e **indFinal 0** (o programa trata o isento como não contribuinte no CFOP, mas respeita a marcação de revenda no indFinal). Confirmar se o contador quer 6107/indFinal 0, 6107/indFinal 1 ou 6101/6102;
- a lista de **CFOP de venda aceitos** (`CFOP_VENDA` em `fiscal-regras.js`): se a marcenaria usa outro (ex.: entrega futura 5116/5117 já está), acrescentar ali.

## A confirmar na homologação (antes de produção)

Conferido nos testes contra provedores simulados que seguem a documentação. A documentação pública deixou em aberto:

- **Focus NFe**: os dados do emitente vão junto (razão social, IE, endereço) e precisam bater com o cadastro da empresa no painel da Focus; nome da lista de pagamento na NF-e (`formas_pagamento`, como na NFC-e), campos das duplicatas (`duplicatas`, `numero_fatura`…), campos de PIS/COFINS zerados para CST 49 (`pis_base_calculo`, `pis_aliquota_porcentual`, `pis_valor`), e o endereço dos arquivos (`caminho_xml_nota_fiscal` vem sem o host; o Klistocch usa o host da API). A Focus numera sozinha por padrão; o Klistocch manda o próprio número e série: não emita pelo painel da Focus.
- **Nuvem Fiscal**: formato do corpo de erro e o que acontece ao repetir a mesma `referencia` (o Klistocch consulta por referência antes de reenviar). O corpo da nota é o XML do próprio Klistocch (conferido contra o XSD da SEFAZ) convertido para JSON com os tipos do leiaute da Nuvem Fiscal.
- **Focus NFe, novos campos**: `icms_aliquota_credito_simples`/`icms_valor_credito_simples` (101), `inscricao_estadual_destinatario`, `valor_desconto`/`valor_frete` por item, o corpo da importação (XML puro com `Content-Type: application/xml`) e o nome do cabeçalho do gatilho (o Klistocch aceita `X-Focus-Webhook` ou `Authorization`).
- **Contador**: ver "Pendências do contador" acima; prazo de cancelamento no PR.

Roteiro sugerido em homologação: emitir uma nota com parcelas, baixar DANFE e XML, carta de correção, cancelar, emitir com NCM errado (rejeição), inutilizar o número pulado.

## Arquivos

- `servidor/emissor.js` — rascunho, padrões, numeração, conferências e o modo direto na SEFAZ.
- `servidor/emissao-api.js` — emissão pelo provedor (referência, consulta antes de reenviar, acompanhamento, XML/PDF).
- `servidor/provedor-focus.js`, `servidor/provedor-nuvemfiscal.js` — os adaptadores; `servidor/provedor-http.js` — pedidos HTTPS e erros.
- `servidor/fiscal-regras.js` — impostos do Simples, operações, CFOP, documentos, rateio, impostos gravados.
- `tools/teste-emissao-api.js` — testes com Focus e Nuvem Fiscal simuladas (roda no CI).
- `tools/teste-fiscal-regras.js` — regras fiscais e regressão da nota de hoje (XSD 4.00); `tools/teste-nfe.js` — SEFAZ simulada com 6101/6107/101.
