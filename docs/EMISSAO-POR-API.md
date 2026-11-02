# NF-e do projeto por provedor (API)

Desde esta versão a NF-e do móvel sai, por padrão, por um **provedor de emissão** em vez de o Klistocch falar direto com a SEFAZ. Mesma decisão do SGPC (29/10): o provedor guarda o certificado A1, assina, fala com a SEFAZ do Paraná e cuida da contingência quando ela cai. O Klistocch continua montando a nota (padrões, conferências, numeração) e guarda o XML autorizado e o DANFE.

Escolha em **Configurações → Nota fiscal eletrônica → Modo de emissão**:

| Modo | Quando usar | O que configurar |
|---|---|---|
| **Focus NFe (API)** | padrão recomendado | token de homologação e token de produção (painel da Focus → Tokens). Empresa e certificado A1 cadastrados no painel da Focus. |
| **Nuvem Fiscal (API)** | alternativa (plano grátis com 1.000 documentos/mês) | Client ID e Client Secret do ambiente (sandbox para homologação). Empresa e certificado no console da Nuvem Fiscal. |
| **Direto na SEFAZ** | só se o contador pedir; instalações antigas que já emitiam assim continuam neste modo | certificado A1 cadastrado no Klistocch |

## Como a emissão funciona

1. O rascunho é o mesmo de antes (CFOP 5101, CSOSN 102, PIS/COFINS 49, NCM por tipo de móvel, parcelas como duplicatas).
2. O número é **reservado e gravado antes** de chamar o provedor. A nota recebe uma referência própria (`nf…`), enviada ao provedor; os dados enviados ficam guardados em `arquivos/nfe/<ref>-dados.json`.
3. Resposta:
   - **autorizada** → baixa e guarda o XML (`<ref>.xml`, obrigação de 5 anos) e o PDF do DANFE (`<ref>.pdf`);
   - **rejeitada pela SEFAZ** → mostra o código, o motivo e a dica; o número vai para a lista de "números sem nota" (Inutilizar);
   - **recusada pelo provedor antes da SEFAZ** (dado inválido) → mostra o campo; se nenhum outro número foi reservado depois, o mesmo número volta a ser o próximo (sem buraco);
   - **processando** → a nota fica "enviando" e o servidor consulta sozinho a cada minuto (por até 2 dias).
4. **Falha de conexão depois do envio**: o Klistocch consulta a referência antes de qualquer nova tentativa. "Enviar de novo" também consulta primeiro e só reenvia (mesma referência, mesmo número, mesmos dados) se o provedor não tiver a nota. Reenviar nunca gera duas notas.
5. Sem conexão, token recusado ou limite de pedidos: a nota fica "enviando" com a explicação; depois de resolver, "Enviar de novo".
6. Cancelamento (até 24 h), carta de correção (até 20) e inutilização vão pelo mesmo provedor da nota. Não dá para trocar o modo de emissão enquanto houver nota em envio.

## A confirmar na homologação (antes de produção)

Conferido nos testes contra provedores simulados que seguem a documentação. A documentação pública deixou em aberto:

- **Focus NFe**: os dados do emitente vão junto (razão social, IE, endereço) e precisam bater com o cadastro da empresa no painel da Focus; nome da lista de pagamento na NF-e (`formas_pagamento`, como na NFC-e), campos das duplicatas (`duplicatas`, `numero_fatura`…), campos de PIS/COFINS zerados para CST 49 (`pis_base_calculo`, `pis_aliquota_porcentual`, `pis_valor`), e o endereço dos arquivos (`caminho_xml_nota_fiscal` vem sem o host; o Klistocch usa o host da API). A Focus numera sozinha por padrão; o Klistocch manda o próprio número e série: não emita pelo painel da Focus.
- **Nuvem Fiscal**: formato do corpo de erro e o que acontece ao repetir a mesma `referencia` (o Klistocch consulta por referência antes de reenviar). O corpo da nota é o XML do próprio Klistocch (conferido contra o XSD da SEFAZ) convertido para JSON com os tipos do leiaute da Nuvem Fiscal.
- **Contador**: CFOP 5101, CSOSN 102, PIS/COFINS CST 49, NCM 9403.40/50/60, prazo de cancelamento no PR.

Roteiro sugerido em homologação: emitir uma nota com parcelas, baixar DANFE e XML, carta de correção, cancelar, emitir com NCM errado (rejeição), inutilizar o número pulado.

## Arquivos

- `servidor/emissor.js` — rascunho, padrões, numeração, conferências e o modo direto na SEFAZ.
- `servidor/emissao-api.js` — emissão pelo provedor (referência, consulta antes de reenviar, acompanhamento, XML/PDF).
- `servidor/provedor-focus.js`, `servidor/provedor-nuvemfiscal.js` — os adaptadores; `servidor/provedor-http.js` — pedidos HTTPS e erros.
- `tools/teste-emissao-api.js` — testes com Focus e Nuvem Fiscal simuladas (roda no CI).
