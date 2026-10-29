# Esquemas XML oficiais (Portal da NF-e)

Cada pasta é um pacote de liberação com os arquivos como foram publicados, para os `include`/`import` relativos continuarem valendo. Cada XSD de entrada compila com `xmllint --schema`.

| Pasta | Conteúdo | Origem |
|---|---|---|
| `nfe/` | Documento NF-e/NFC-e 4.00 (`nfe`, `leiauteNFe`, `tiposBasico`, `DFeTiposBasicos`) do PL_010g v1.03, o mais recente (QR Code versão 3 da NFC-e com contingência, DANFE tipo 6); consulta de situação e inutilização do PL_010d (NT 2026.004, CNPJ alfanumérico); envio de lote, recibo, status do serviço e `procNFe`, que os PL_010 não trazem, do PL_009h | PL_010g_v1.03, PL_010d_NT2026.004, PL_009h_V4_00_NT_2020_005_v120 |
| `eventos/envelope/` | `envEvento`/`retEnvEvento` e `procEventoNFe` genéricos | PL_Evento |
| `eventos/cancelamento/`, `cancelamento-substituicao/`, `cce/`, `epec-nfe/`, `epec-nfce/`, `manifestacao-destinatario/`, `ator-interessado/`, `entrega/`, `insucesso/`, `conciliacao-financeira/` | Eventos por tipo | pacotes Evento_* |
| `eventos/reforma/` | Eventos da reforma tributária (IBS/CBS) | Eventos_RTC |
| `dfe-distribuicao/` | `distDFeInt` e retorno | PL_NFeDistDFe_104 |
| `consulta-cadastro/`, `consulta-gtin/`, `consulta-situacao-v2/` | Consultas auxiliares | NT 2026.004, PL_ConsultaGTIN, ConSitNFe |

Alterações em relação aos originais:
- `eventos/manifestacao-destinatario/retEnvConfRecebto_v1.00.xsd` veio em ISO-8859-1 com declaração UTF-8 e não abria no parser; foi convertido para UTF-8 (só um comentário tem acento).
- `eventos/reforma/e112120_v1.00 .xsd` perdeu o espaço do nome.
- Removidos `tmp0000.xsd` (insucesso) e `leiauteEPEC_v1.00.xsd.bak`.
