# @klistocch/fiscal-br (vindo do SGPC @sgpc/fiscal-br)

Motor tributário do Brasil trazido do SGPC (branch `feat/faturamento-xml-nfe`). No Klistocch ele é carregado pelo
`servidor/server.js` (`await import('./fiscal/src/index.ts')`, Node >= 22.18, sem dependências) e usado para: assinatura
e protocolo da Distribuição DF-e e da ciência (`servidor/sefaz.js`), leitura do certificado A1 (`servidor/certificado.js`),
emissão, cancelamento, carta de correção e inutilização da NF-e modelo 55 (`servidor/emissor.js`), DANFE em HTML,
Simples Nacional (Anexo II) e formação de preço.

## Paraná (SEFAZ-PR): endereços NÃO CONFERIDOS

A Klistocch fica em Curitiba e emite pela SEFAZ do Paraná, que tem ambiente próprio para a NF-e (modelo 55).
`AUTORIZADOR_POR_UF.PR = 'PR'` usa os hosts `nfe.sefa.pr.gov.br` (produção) e `homologacao.nfe.sefa.pr.gov.br`
(homologação), com caminhos `/nfe/NFeStatusServico4`, `/nfe/NFeAutorizacao4`, `/nfe/NFeRetAutorizacao4`,
`/nfe/NFeConsultaProtocolo4`, `/nfe/NFeInutilizacao4` e `/nfe/NFeRecepcaoEvento4` (sem `.asmx`).

**Situação em 2026-10-29: não confirmado.** A Relação de Serviços Web do Portal da NF-e
(https://www.nfe.fazenda.gov.br/portal/webServices.aspx) não pôde ser aberta daqui (o site bloqueia leitura automática)
e os próprios hosts da SEFAZ-PR não estavam acessíveis da máquina de desenvolvimento. Os endereços seguem o padrão conhecido
da SEFAZ-PR para a NF-e 4.00, mas **antes da primeira emissão em homologação** confira cada URL na Relação de Serviços Web
(aba NF-e, autorizador PR) e registre aqui a data da conferência. A NFC-e do PR não está cadastrada.

Também a confirmar na homologação real: a ação SOAP enviada no cabeçalho (o pacote manda `<wsdl>/nfeDadosMsg` para os
serviços da UF; alguns servidores pedem o nome da operação do WSDL, como `nfeAutorizacaoLote`) e a cadeia ICP-Brasil
(no Windows vêm as raízes do sistema; o instalador também traz `icp-brasil.pem`, usado como `KLISTOCCH_CA_EXTRA`).

## O que já faz

- Formação de preço para **Simples Nacional**, **Lucro Presumido** e **Lucro Real**, portada da planilha de referência (abas "Preço de Venda SC" e "Interestadual").
- **ICMS-ST** por **pauta** ou **MVA**, com dedução do ICMS próprio e crédito presumido de ICMS (ex.: SC 13%).
- **Simples Anexo II**: faixa por RBT12, alíquota efetiva, partilha do DAS e ICMS fora do DAS (6ª faixa e acima do sublimite).

- **Custo líquido de crédito** das compras (`custoLiquidoCompra`): PIS/COFINS só no Lucro Real, ICMS/IPI em Presumido e Real, nada no Simples; créditos por perfil (alíquota × base) ou pelos valores da nota.
- **Leitor de NF-e de compra** (`lerNfe`): cabeçalho e itens com ICMS, IPI, PIS, COFINS e ICMS-ST, sem dependências e sem aceitar DOCTYPE/ENTITY.

- **Entrada de estoque por lote** (`entradasDaNfe`): liga cada item da NF-e de compra a produto, perfil e lote, com custo líquido de crédito, chave de idempotência (`chave:item`) e **perfis de compra versionados por vigência** (`perfilVigente`). Os vínculos vêm pré-preenchidos pela tela e são sempre editáveis.

- **Venda faturada** (`montarVendaFaturada`): o último passo antes da NF. Baixa por lote em **FEFO** (só lote liberado e não vencido; quarentena e reprovado ficam de fora), **parcelas** em centavos com prazo em dias, impostos do item **pré-preenchidos** (cenário de venda e ICMS-ST por pauta/MVA) e aviso de crédito/inadimplência (`avisar` ou `bloquear`, por política). `editarImposto` deixa todo campo editável e registra valor sugerido, valor final, quem e quando, recalculando total e parcelas.

- **Assinatura da NF-e** (`assinarNfe`, `verificarAssinaturaNfe`): XMLDSig enveloped, C14N inclusiva e RSA-SHA1 (o que a NF-e 4.00 exige), com canonicalizador próprio (`canonicalizar`) sem dependências. Os testes conferem a saída contra **xmllint** (c14n) e **OpenSSL** (digest e assinatura), implementações independentes. A chave vem do chamador (cofre); os testes usam certificado autoassinado gerado na hora e apagado no fim.

## O que ainda não faz

- Persistência (banco), telas e a importação em lote de XMLs: aqui só a regra de negócio.
- DANFE (impressão da NF-e e do cupom da NFC-e) e a contingência da NFC-e de ponta a ponta (fila de envio posterior). Os demais eventos (EPEC, ator interessado, entrega, etc.) ainda não têm gerador. A verificação de assinatura não valida a cadeia ICP-Brasil nem a validade do certificado.
- Apuração mensal (IRPJ, CSLL, adicional), CBS/IBS/Imposto Seletivo, SPED Fiscal.
- Aritmética decimal exata e arredondamento da NF-e: aqui os valores são `number`, bons para precificar e conferir com a planilha, mas a emissão fiscal vai precisar de decimal exato.

Alíquotas e tabelas aqui são **valores iniciais da planilha, não verdade fiscal**: o produto as trata como cadastro editável e versionado, e devem ser validadas por contador.

## Pontos para validar com o contador

1. Em Presumido/Real, a planilha calcula o ICMS próprio da ST sobre o **custo** (`custo ÷ (1 − ICMS) × ICMS`); no Simples, sobre o **preço**. O código reproduz a planilha; confirmar qual está certa.
2. Dedução do ICMS próprio no Simples (alíquota nominal ou só a parcela paga no DAS): Convênio ICMS 142/2018 e RICMS do estado.
3. Premissas de PIS/COFINS e a presunção da LC 224/2025 marcadas na própria planilha.

4. Crédito de PIS/COFINS no Lucro Real: a planilha, no perfil "Manual (NF)", usa os valores de PIS/COFINS digitados da nota (os do fornecedor). O crédito do comprador normalmente é a alíquota dele sobre a base; confirmar qual vale. O código aceita os dois modos.
5. Custo de aquisição do item: `produto + frete + seguro + outras − desconto + IPI + ICMS-ST`. Confirmar o tratamento de IPI e ST com o contador.

6. ICMS-ST na venda: o ICMS próprio deduzido usa a alíquota nominal sobre o valor da mercadoria (como no Simples da planilha). Confirmar o tratamento por estado e por regime.

## Testes

```sh
cd servidor/fiscal
npm test        # Node >= 22.18, sem dependências
```

O caso Lucro Real/Cerveja confere com os valores da planilha (preço 2,126; ICMS-ST 0,5863; preço com ST 2,713). Os casos do Simples conferem a alíquota efetiva e a partilha com a planilha; o preço do Simples é derivado das fórmulas da planilha, que não traz valor em cache para esse regime.

## Transmissão em homologação (SC)

`src/sefaz.ts` fala SOAP 1.2 com TLS mútuo com os webservices da NF-e 4.00 (status, autorização, recibo, consulta de situação). SC usa a SVRS para a NF-e modelo 55; **confira os endereços em `enderecoServico` contra a tabela oficial do Portal da NF-e antes de produção**.

`bin/homologacao.ts` roda na máquina de quem tem o certificado A1; ele só lê o `.pfx` em memória (`src/pkcs12.ts`, sem openssl, inclusive A1 com RC2-40), envia a cadeia da AC no TLS, confia nas raízes do sistema (a SEFAZ usa ICP-Brasil, que o Windows tem e o Node não), a senha vem de `SGPC_CERT_SENHA` e nada é gravado:

```
export SGPC_CERT_SENHA='…'
node bin/homologacao.ts status    --uf SC --pfx cert.pfx
node bin/homologacao.ts emitir    --uf SC --pfx cert.pfx --nota exemplos/nota-homologacao.json
node bin/homologacao.ts consultar --uf SC --pfx cert.pfx --chave <44 caracteres>
node bin/homologacao.ts cancelar  --uf SC --pfx cert.pfx --chave <44> --protocolo <nProt da autorização> --justificativa "mínimo 15 caracteres"
node bin/homologacao.ts corrigir  --uf SC --pfx cert.pfx --chave <44> --correcao "mínimo 15 caracteres" [--sequencia 2]
node bin/homologacao.ts manifestar --uf SC --pfx cert.pfx --chave <44> --tipo ciencia|confirmacao|desconhecimento|nao-realizada [--justificativa "…"]
node bin/homologacao.ts distribuicao --uf SC --pfx cert.pfx [--nsu 0 | --chave <44>] [--saida pasta]
node bin/homologacao.ts inutilizar --uf SC --pfx cert.pfx --serie 1 --de 10 --ate 12 --justificativa "mínimo 15 caracteres"
```

Antes de `emitir`, edite `exemplos/nota-homologacao.json`: o CNPJ, a IE e o endereço do emitente devem ser os do certificado; o destinatário, o NCM, o CEST, o CFOP e os valores de imposto precisam ser coerentes. Em homologação a SEFAZ também rejeita se faltar o texto de homologação (o gerador já o coloca). Produção só com `--producao`.

`cancelar` (evento 110111), `corrigir` (carta de correção 110110) e `inutilizar` usam o CNPJ do certificado, assinam o evento, validam o retorno (135/136/155 e 102) e salvam o `procEventoNFe` / `ProcInutNFe`. A carta de correção não vale para valores, troca de partes nem datas, e o cancelamento tem prazo legal; as regras ficam com a SEFAZ.

`distribuicao` consulta o DF-e no Ambiente Nacional (as NF-e emitidas contra o CNPJ do certificado) e `manifestar` registra a manifestação do destinatário, que também vai ao Ambiente Nacional e é assinada pelo destinatário. A distribuição tem regra própria: até 50 documentos por chamada, sempre a partir do último NSU, e **uma hora de espera** quando não há mais nada (137, ou ultNSU igual a maxNSU); fora disso a RFB devolve 656 e bloqueia o CNPJ por uma hora. O programa avisa a hora da próxima consulta; o serviço na nuvem deve guardar o último NSU por empresa e respeitar essa espera. Os endereços do Ambiente Nacional ainda precisam de conferência contra a Relação de Serviços Web do Portal da NF-e.

**Reforma tributária (IBS, CBS e Imposto Seletivo).** O item aceita `ibsCbs` (CST, cClassTrib, base e alíquotas, com redução opcional) e `is` (ad valorem e específico por unidade); o gerador calcula os valores e monta os grupos `IBSCBS`, `IS`, `IBSCBSTot` e `ISTot` do PL_010g. `ALIQUOTAS_IBS_CBS_2026` traz as alíquotas do ano de teste (CBS 0,9%, IBS 0,1%), que só são destacadas e não mudam o total da nota. CST, cClassTrib e base vêm do motor tributário e precisam de validação do contador; o Imposto Seletivo (bebidas alcoólicas e açucaradas) vale a partir de 2027.

**NFC-e (modelo 65).** A nota com `"modelo": 65` (veja `exemplos/nfce-homologacao.json`) sai com DANFE NFC-e (`tpImp` 4), destinatário opcional, troco (`valorPago`) e grupo de cartão, e vai para a SVRS da NFC-e. Depois de assinada, recebe o `infNFeSupl` com o QR Code e a URL de consulta da SEF/SC. O QR Code é da **versão 3** (NT 2025.001): na emissão normal não precisa de CSC; na contingência off-line (`tipoEmissao` 9) ele leva dia, valor e destinatário assinados com o certificado. A versão 2 (hash com o CSC) continua disponível com `--qrcode 2 --csc-id <id>` e o CSC na variável `SGPC_CSC`. O gerador recusa o que a SEFAZ rejeitaria na NFC-e: venda não presencial, consumidor não final, cobrança, destinatário contribuinte, CFOP fora do estado e cartão sem `tpIntegra`.

Pendências da NFC-e em SC: os TTDs 706 a 710 deixaram de existir em 31/01/2025 (comunicado da SEF/SC de 04/02/2025). Hoje o credenciamento do emitente sai da **autorização de uso do PAF-NFC-e**, que a empresa desenvolvedora (o SGPC) cria no sistema SAT da SEF/SC, aplicativo "CEI – Manutenção de Autorização de Uso de PAF-NFC-e e de BP-e", informando a IE ou a raiz do CNPJ de cada emitente; a SVRS cadastra a empresa sozinha até a manhã seguinte. Para isso o SGPC precisa estar credenciado em SC como desenvolvedor de PAF-NFC-e. As normas atuais são o Ato DIAT 54/2026 (credenciamento da desenvolvedora e especificação de requisitos do PAF, que revogou o Ato DIAT 38/2020 e já foi alterado pelo Ato DIAT 62/2026) e o Ato DIAT 56/2026 (laudo de conformidade do PAF); não li os textos completos, então a contingência e o laudo precisam ser conferidos no portal legislacao.sef.sc.gov.br. O CSC é gerado pelo responsável da empresa no site da SEF/SC (certificado digital e vínculo com a empresa; até 2 por raiz de CNPJ em cada ambiente). Também falta confirmar, na homologação, os endereços do QR Code, o formato da assinatura da contingência na versão 3 e o DANFE NFC-e.

Os testes usam um servidor HTTPS local com certificados autoassinados (nunca a SEFAZ).

### Servidor Linux (nuvem): cadeia ICP-Brasil

Os servidores da SEFAZ usam certificados da ICP-Brasil, que o Windows aceita e a lista de raízes do Linux não. No servidor, gere o bundle a partir do pacote oficial do ITI e aponte `KLISTOCCH_CA_EXTRA` (ou `SGPC_CA_EXTRA`) para ele (arquivo PEM ou pasta de `.pem`/`.crt`):

```
node bin/icp-brasil.ts --saida /etc/sgpc/icp-brasil.pem      # baixa o ACcompactado.zip do ITI
SGPC_CA_EXTRA=/etc/sgpc/icp-brasil.pem node ...
```

O programa lista as raízes com a impressão SHA-256: confira com as publicadas pelo ITI antes de pôr em produção. O bundle é para confiar no servidor da SEFAZ; o certificado A1 da empresa continua vindo do cofre.

### Ensaio sem SEFAZ (servidor simulado)

```
node bin/sefaz-simulada.ts --porta 8443 --ca-saida /tmp/ca.pem      # num terminal
node bin/homologacao.ts emitir --pfx cert.pfx --nota nota.json --simulada https://127.0.0.1:8443 --ca /tmp/ca.pem
```
O simulado exige certificado de cliente, valida o `enviNFe` no XSD, confere a assinatura e rejeita chave repetida (539) e ambiente de produção (252). Não conhece regras de negócio da SEFAZ.

`exemplos/nota-homologacao-simples.json` é uma nota mínima de Simples Nacional (CSOSN 102) para consumidor final, com o emitente `ISENTO` de IE e o CNPJ preenchido a partir do certificado (`"cnpj": "DO_CERTIFICADO"`). Serve para provar envio, esquema e assinatura mesmo com uma empresa sem IE: nesse caso a SEFAZ deve responder com rejeição cadastral, não de esquema (225) nem de assinatura (297/298).

## DANFE (NF-e)

`node bin/danfe.ts --xml nfe-proc.xml` gera o DANFE em HTML (A4, com código de barras Code 128C da chave) e, se o Chromium do Playwright estiver disponível, o PDF. O layout ainda precisa de revisão do contador/fiscal.

## Escopo

O SGPC emite só NF-e modelo 55. A NFC-e (modelo 65) saiu do escopo (decisão de 27/10/2026): o código de NFC-e e o DANFE de cupom ficam no repositório, mas sem credenciamento na SEF/SC não devem ser usados em produção.
