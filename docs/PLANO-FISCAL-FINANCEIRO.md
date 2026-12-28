# Klistocch · emissor de NF-e, módulo financeiro e interface nova

Plano de implementação escrito em 2026-10-29 (revisão do Fable; implementação pelo Opus). Fonte das peças: SGPC,
repositório `felipebosini-rgb/sgpc`, branch `feat/faturamento-xml-nfe` (PRs #1–#7, abertas) e PRs #6/#11 (interface, já em `main`).

## 0. Regras de economia (leia antes de abrir qualquer arquivo)

- **Não leia arquivos inteiros.** `web/index.html` tem 2 300 linhas, muitas com 300+ caracteres. Use o mapa da seção 7
  e `sed -n`/`Read` com offset. `servidor/server.js` (700 linhas) idem.
- **Não reescreva o que já existe.** O motor fiscal já está copiado em `servidor/fiscal/` (87 testes passando com
  `cd servidor/fiscal && npm test`). Mude nele só o que a seção 2 pede. Não porte TypeScript para JavaScript: o Node ≥ 22.18
  roda `.ts` direto (type stripping), sem dependências.
- **Não reinvente o padrão do Klistocch.** Toda rota segue o modelo de `/api/cobranca/*` em `server.js` (papel `admin`/`campo`,
  `json()`, `ErroCobranca` com `codigo`/`mensagem`, só-no-computador-do-servidor com `local(req)`). Toda tela segue
  `bancoCfgHTML`/`bancoCarregar`/`bancoSalvar` (configuração) e `modalPagamentos`/`subPagamentos` (formulário). Chamadas ao
  servidor pela tela: `cobrApi(m, path, obj)` e `window.KlNet.api`.
- **Testes já prontos** em `/tmp/kltest/` (se a pasta existir nesta sessão): `t4` boleto Asaas, `t6` papel campo, `t9` Sicredi,
  `t10` certificado, `t11` segurança/backup, `t14` notas/arquivos, `t15` Receita simulada (`sefaz-falsa.js`), `t16` tela
  compras/custo (Playwright em `/home/claude/.npm-global/lib/node_modules/playwright`). Servidor de teste: `KLISTOCCH_DADOS=<pasta>
  KLISTOCCH_SEM_NAVEGADOR=1 node servidor/server.js`; pedidos vindos de `192.0.2.2` simulam a rede (127.0.0.1 é sempre admin).
- **Antes de publicar:** `node tools/checar-tela.js web/index.html` (pega função chamada e não definida), `node tools/fumaca.js servidor`,
  `node tools/demo.js` (demonstração), e o CI (`.github/workflows/gerar.yml`) precisa passar nos três jobs.
- Commits em português, pequenos, um por bloco abaixo. Rodapé: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` e a
  linha `Claude-Session` da sessão em uso.

## 1. O que o SGPC trouxe e o que o Klistocch já tem

| Peça do SGPC (`servidor/fiscal/src/`) | Klistocch hoje | Decisão |
|---|---|---|
| `nfe-xml.ts` gerarXmlNfe (NF-e/NFC-e 4.00, chave, ICMS/CSOSN, PIS/COFINS, IPI, cobr/dup, pag, infRespTec) | nada | **usar** para emitir a NF-e da venda do móvel |
| `assinatura.ts` + `c14n.ts` (XMLDSig em Node puro) | `sefaz.js` assina a ciência por PowerShell/.NET, só no Windows | **substituir**: assinatura em Node, funciona em qualquer máquina e nos testes |
| `pkcs12.ts` lerPfx (lê .pfx sem openssl, inclusive RC2-40) | `certificado.js` só valida com `tls.createSecureContext` | **usar** no cadastro do certificado (titular, validade, CNPJ do certificado) |
| `sefaz.ts` chamar()/enderecoServico (SOAP 1.2, mTLS, só **SC/SVRS**) | `sefaz.js` soap() próprio para Distribuição DF-e e evento | **usar**; **acrescentar o Paraná** (seção 2) |
| `dfe.ts` (distDFeInt, lerRetornoDistDfe, proximaConsulta, resumos) | `sefaz.js` pedidoDist/lerRetDist/rodada | **substituir** a parte de protocolo; manter a rotina do Klistocch (estado, ciência, espera de 1 h) |
| `eventos.ts` (cancelamento, CC-e, manifestação, inutilização) | `sefaz.js` eventoCiencia | **usar** para a ciência e para cancelar/corrigir a NF-e emitida |
| `nfe.ts` lerNfe (nota de compra) | `notas.js` lerNFe (igual, mais `custo` do item) | **manter o do Klistocch** (já ligado a materiais/preço); nada a fazer |
| `danfe.ts` (DANFE em HTML, A4 e cupom) | nada | **usar**: servir o HTML, o usuário imprime/gera PDF no navegador |
| `simples.ts` (Anexo II, alíquota efetiva, partilha) · `preco.ts` formarPreco | custo do projeto × multiplicador fixo | **usar** no preço sugerido e no DAS estimado |
| `venda.ts` (FEFO por lote, parcelas, impostos editáveis com registro) | parcelas já existem em `projetos.parcelas` | **usar só** `editarImposto`-padrão (registro de quem mudou) e `gerarParcelas`; FEFO não se aplica a móvel sob medida |
| `credito.ts`, `entrada.ts` (crédito de PIS/COFINS/ICMS, perfis por vigência) | marcenaria é Simples: não há crédito | **não usar** agora |
| `qrcode.ts`, `barcode.ts`, `nfce.ts` | — | ficam no pacote (DANFE usa o código de barras); NFC-e **fora de escopo** |
| Interface: `prod/tela_inicio.js` (Início em blocos, busca, avisos), menu agrupado/recolhível (#11), janela própria do Edge (`windows/launcher/SGPC.cs:76`, `--app=`) | barra lateral + resumo | **adaptar** (seção 5) |

Limites herdados que valem aqui: aritmética em `number` (os impostos usam centavos em BigInt; conferir totais com os testes),
DANFE sem conferência fiscal final, endereços do Ambiente Nacional a confirmar na Relação de Serviços Web do Portal da NF-e.

## 2. Bloco 1 · base: Node 22.22, pacote fiscal e certificado

1. `.github/workflows/gerar.yml`: `$node = 'v22.22.0'` (hoje 22.11.0; type stripping sem flag exige ≥ 22.18). Empacotar também
   `servidor/fiscal/src/**` (não `test/`, `schemas/`, `exemplos/`, `bin/`). Ajustar `instalador/klistocch.iss` (`Source: "pacote\fiscal\*"`,
   `recursesubdirs`). CI: acrescentar `cd servidor/fiscal && npm test` no job android (tem xmllint) ou um passo próprio.
2. `servidor/server.js`: carregar o pacote uma vez: `const fiscal = await import('./fiscal/src/index.ts')` dentro de uma função
   `async function iniciar()` que envolve o `server.listen`. Guardar em `let fiscal` acessível às rotas. Se o import falhar
   (Node antigo), logar "Node 22.18 ou mais novo é necessário para a parte fiscal" e seguir sem ela (rotas fiscais devolvem 503 `sem_fiscal`).
3. `servidor/sefaz.ts`? **Não.** Reescrever `servidor/sefaz.js` por dentro: `soap()` → `fiscal.chamar({...})` com
   `mtls` vindo de `fiscal.lerPfx(pfx, senha)`; `pedidoDist` → `fiscal.distPorUltNsu`; `lerRetDist` → `fiscal.lerRetornoDistDfe`
   (+ `fiscal.lerResumoNfe`); `eventoCiencia`+`assinarWindows` → `fiscal.gerarEventoManifestacao` + `fiscal.assinarEvento`;
   `lerRetEvento` → `fiscal.lerRetornoEvento`. Apagar `SCRIPT_ASSINA`, `assinarWindows`, `cas()`/`icp-brasil.pem` (o
   `confiancaPadrao()` do pacote já trata a cadeia: no Windows confia nas raízes do sistema; `SGPC_CA_EXTRA`→ renomear para
   `KLISTOCCH_CA_EXTRA` ou aceitar os dois). Manter `rodada()`, `est.pendentes`, a espera de 1 h e a interface usada por `server.js`
   (`consultarReceita`, `resumoNfe`). **`/tmp/kltest/t15.js` deve continuar passando** (a SEFAZ simulada `sefaz-falsa.js` fala o
   mesmo SOAP; ajuste só se a ação SOAP mudar). Remover `tools/teste-assinatura.js` do CI e trocar por um teste Node puro
   (`fiscal.verificarAssinatura` sobre o evento gerado) em `tools/`.
4. `servidor/certificado.js`: `guardar()` usa `fiscal.lerPfx` para validar, extrair titular, validade e **CNPJ do certificado**
   (guardar em `cfg.certificados[id].cnpj`); recusar vencido como hoje. `tlsDe()` passa a devolver `{ pfx, passphrase }` **e**
   `{ cert, key, ca }` PEM (saída do `lerPfx`), para `sefaz.ts`/`https.request`.
5. `sefaz.ts` do pacote: acrescentar o autorizador **do Paraná** (a Klistocch é de Curitiba). O PR tem SEFAZ própria para a NF-e
   (modelo 55): hosts `nfe.sefa.pr.gov.br` (produção) e `homologacao.nfe.sefa.pr.gov.br` (homologação), serviços
   `NFeStatusServico4`, `NFeAutorizacao4`, `NFeRetAutorizacao4`, `NFeConsultaProtocolo4`, `NFeInutilizacao4`, `NFeRecepcaoEvento4`,
   **caminhos `/nfe/<Serviço>` e sem `.asmx`** — **confirmar cada URL na Relação de Serviços Web do Portal da NF-e antes de
   marcar como pronto**, e registrar no README do pacote a data da conferência. Estrutura: `AUTORIZADOR_POR_UF.PR = 'PR'` e uma
   entrada `PR` na tabela de hosts/caminhos; teste em `test/` com `enderecoServico('PR', 2, 'statusServico')`.

## 3. Bloco 2 · emissor de NF-e (modelo 55) do projeto

Caso de uso: ao fechar a venda (projeto sai de orçamento) ou na entrega, o escritório emite a NF-e do móvel para o cliente.
Marcenaria no **Simples Nacional**, venda de produção própria dentro do PR: CFOP **5101**, CSOSN **102** (sem permissão de
crédito), PIS/COFINS CST **49**, IPI não destacado no Simples (sem grupo IPI; se o pacote exigir, CST 53), NCM da posição
**9403** (9403.40 cozinha, 9403.50 dormitório, 9403.60 demais em madeira) — tudo como **padrão editável** no cadastro fiscal,
com aviso "confirme com o contador". Venda interestadual ou cliente contribuinte ficam fora da primeira versão (recusar com mensagem).

Dados (`cfg.fiscal`, só no computador do servidor, via `/api/fiscal/config` GET/POST, senhas por `segredo.js`):
emitente (razão social, fantasia, CNPJ, IE, CRT=1 Simples, endereço com `cMun` IBGE — Curitiba 4106902 — e CEP), `serie`,
`proximoNumero`, `ambiente` (2 homologação por padrão), `certificado` (id de `cfg.certificados`), `responsavelTecnico`
(opcional; CNPJ/contato de Felipe Bosini), `padroes` (CFOP, CSOSN, NCM por tipo de móvel, natureza da operação "Venda de
móveis de fabricação própria"), `informacoesComplementares` (texto do Simples: "Documento emitido por ME ou EPP optante pelo
Simples Nacional; não gera direito a crédito fiscal de IPI").

Coleção nova `notasFiscais` (em `COLS`, **nunca** vai ao campo: `paraCampo` devolve `undefined`): `{ id: chave, projetoId,
clienteId, numero, serie, ambiente, status: 'rascunho'|'enviando'|'autorizada'|'rejeitada'|'cancelada'|'denegada', cStat,
xMotivo, protocolo, emitidaEm, valor, itens, parcelas, xmlArquivo, eventos: [] }`. XML `procNFe` e eventos gravados em
`DADOS/arquivos/nfe/<chave>.xml` (entram no backup externo; **não** no celular).

Rotas (admin; emitir/cancelar só `local(req)`? não — o escritório em outro PC também emite: exigir papel admin, não `local`):
- `POST /api/fiscal/rascunho {projetoId}` → monta `DadosNfe` a partir do projeto e do cliente, devolve itens/impostos/parcelas
  sugeridos (um item por projeto, ou um por `custo.itens`? **um item = o projeto**, descrição `nome` + material; quantidade 1
  "UN"; valor = `projeto.valor`; parcelas = `projeto.parcelas` com `tPag` 15 boleto/17 PIX/01 dinheiro conforme a parcela).
  Valida: cliente com CPF/CNPJ válido e endereço completo (`enderecoCompleto`), UF = PR, valor > 0, certificado não vencido.
- `POST /api/fiscal/emitir {projetoId, ajustes}` → reserva o número (**incrementa `proximoNumero` e grava config antes de
  chamar a SEFAZ**), gera XML, assina, envia síncrono (`enviNFe` com `indSinc=1`), trata: 100/150 autorizada → grava procNFe;
  rejeição → status `rejeitada` com cStat/xMotivo **sem** devolver o número (a numeração pulada é inutilizada depois, botão
  "Inutilizar"); duplicidade 204/539 ou falha de rede após o envio → `consSitNFe` pela chave antes de qualquer nova tentativa
  (mesma ideia do `emitindo` dos boletos). Lote assíncrono (105/recibo) → guardar `recibo` e consultar com `consReciNFe`.
- `POST /api/fiscal/cancelar {chave, justificativa}` (evento 110111, ≥15 caracteres, só autorizada e dentro do prazo), 
  `POST /api/fiscal/cce {chave, correcao}` (110110), `POST /api/fiscal/inutilizar {de, ate, justificativa}`,
  `GET /api/fiscal/danfe/:chave` (HTML de `danfeHtml(procNFe)`, `Content-Disposition: inline`), `GET /api/fiscal/xml/:chave`,
  `POST /api/fiscal/status` (status do serviço, para o botão "Testar SEFAZ").
- Toda chamada à SEFAZ passa por um helper único `sefazCtx()` que lê `cfg.fiscal`, abre o certificado e monta `mtls`.

Tela (`modalNota` em `web/partes/nota-projeto.js`, `fiscalCfgHTML` em `web/partes/fiscal-config.js`; só escritório,
`modOn('fiscal')` novo módulo em Configurações, desligado por padrão):
- Cartão do projeto (`modBtns`): botão **Nota fiscal** quando `status !== 'orcamento'`; mostra badge `Autorizada nº 123`,
  `Rejeitada`, `Cancelada`.
- `modalNota(pid)`: rascunho com emitente/destinatário resumidos, item editável (descrição, NCM, CFOP, CSOSN, valor), parcelas
  e meio de pagamento, texto complementar, e o aviso de homologação quando `ambiente=2`. Botão **Emitir**; depois, **DANFE**,
  **Baixar XML**, **Carta de correção**, **Cancelar** (com justificativa). Erros da SEFAZ em português: código + xMotivo + o
  que fazer (tabela curta para 204, 217, 225, 539, 778, 999).
- Configurações → **Nota fiscal eletrônica** (`fiscalCfgHTML`, mesmo padrão do banco): emitente, série/número, ambiente,
  certificado, padrões, responsável técnico, botão "Testar SEFAZ".

Testes: `t17-nfe.js` com uma **SEFAZ simulada** (reaproveitar `/tmp/kltest/sefaz-falsa.js` e, melhor, `servidor/fiscal/bin/sefaz-simulada.ts`,
que valida XSD, assinatura, duplicidade, eventos): emite, rejeita (CPF inválido), duplicidade sem número novo, cancela, DANFE abre,
número avança, campo não vê `notasFiscais`, `/api/fiscal/*` 403 para campo. `npm test` do pacote continua verde.

## 4. Bloco 3 · módulo financeiro

O Klistocch já tem contas a **receber** (parcelas, boleto Asaas/Sicredi, baixa automática, inadimplência) e preço das
matérias-primas pelas notas de compra. Falta:

1. **Contas a pagar** — coleção `contasPagar` `{ id, descricao, fornecedor, valor, vence, pagoEm, origem: 'nota'|'manual',
   notaChave?, categoria: 'material'|'fixa'|'imposto'|'outro', recorrente?: {cada:'mes'} }`. Ao importar/baixar uma nota de
   compra (`notas.guardarNota`), criar as contas a partir das duplicatas do XML (`cobr/dup`: `nDup`, `dVenc`, `vDup`; se não
   houver, uma conta no valor total vencendo na emissão + 28 dias, marcada "confirmar vencimento"). Tela em **Financeiro**
   (aba nova, só escritório): lista por vencimento, marcar pago, lançar manual, filtro mês. Campo não recebe.
2. **Fluxo de caixa** — na mesma aba: por mês (6 meses), a receber (parcelas em aberto por `vence`), a pagar, saldo projetado,
   e o realizado do mês (pagoEm). Barras simples em HTML/CSS no padrão `.custo-res`/`.pl` da tela (sem biblioteca).
3. **DAS estimado** — `cfg.fiscal.rbt12` (receita bruta dos últimos 12 meses, editável; sugerir a soma de `parcelas.pagoEm`/notas
   autorizadas dos 12 meses) → `fiscal.aliquotaEfetiva(rbt12)` e `partilhaDas` (Anexo II). Mostrar "DAS estimado do mês ≈
   alíquota × faturamento do mês", com o aviso de que o contador apura. Marcenaria sob encomenda é indústria (Anexo II);
   deixar o anexo como opção (II padrão, I e III disponíveis só se a tabela existir no pacote — hoje só Anexo II; não inventar
   tabelas: se outro anexo for escolhido, pedir a alíquota efetiva à mão).
4. **Preço sugerido** no `modalCusto` (em 2026-11 trocado pelo "preço por dentro", ver `docs/CUSTO-E-PRECO.md`): trocar o multiplicador fixo por `fiscal.formarPreco({ regime:'simples', custoLiquido:
   custo.total, simples: { aliquotaDas, icmsNoDas, comissao, frete, margem, deducaoIcmsProprio:'nominal', icmsForaDoDas:false } })`,
   com margem e comissão editáveis e gravadas em `cfg.fiscal.precificacao`. Manter o multiplicador como alternativa quando o
   módulo fiscal estiver desligado.
5. **Pagamentos da NF-e**: ao emitir, as parcelas do projeto viram `cobr/dup`; ao baixar um boleto, nada muda na nota (a nota
   registra a cobrança, não a quitação).

## 5. Bloco 4 · interface nova (do SGPC PRs #6 e #11), adaptada

Pequeno e visual; não mexer no que funciona:
1. **Início em blocos** (`viewInicio`, aba padrão do escritório): tiles com número e cor da marca — Orçamentos em aberto,
   Em produção, Instalações da semana, Inadimplentes, Itens de nota para ligar, Contas a pagar nesta semana, Notas fiscais
   pendentes; cada tile leva à aba/filtro (`setTab` + `S.filtro`). Abaixo, **Hoje** (eventos de hoje da agenda) e **Avisos**
   (garantias a vencer, backup sem pasta, certificado a vencer em 30 dias, Receita com erro). Busca rápida (`/` já foca `#q`):
   caixa no Início que procura cliente/projeto e abre. Fonte do desenho: `sgpc/prod/tela_inicio.js` (167 linhas; ler só
   `infoTile`, `avisosApp`, `viewInicio`).
2. **Menu lateral recolhível** (botão no topo da lateral, estado em `localStorage`), grupos "Escritório" (Início, Clientes,
   Projetos, Agenda, Financeiro, Compras) e "Sistema" (Configurações). No campo nada muda.
3. **Janela própria** no launcher (`launcher/Klistocch.cs` → `AbrirSistema()`): tentar `msedge.exe --app=http://localhost:<porta>`
   (`App Paths\msedge.exe` no registro), cair para o navegador padrão se não houver Edge. Fonte: `sgpc/windows/launcher/SGPC.cs:70–90`.
4. Demonstração (`web/demo-shim.js`): acrescentar dados de exemplo de contas a pagar, uma NF-e autorizada e o Início; regenerar
   com `node tools/demo.js`; publicar de novo o artefato da demonstração se a sessão tiver o link.

## 6. Ordem, entregas e critério de pronto

1. Bloco 1 (base) → commit → CI verde → `t15` e `t10` passando sem PowerShell.
2. Bloco 2 (NF-e) → `t17-nfe` verde → commit.
3. Bloco 3 (financeiro) → testes de contas a pagar/fluxo/DAS → commit.
4. Bloco 4 (interface) → `t1`/`t16`/`t7` ainda verdes + captura do Início → commit.
5. Relatório final curto: o que ficou pronto, o que **falta validar com certificado real em homologação do PR** (status 107,
   autorização 100, cancelamento 135), o que o **contador** precisa confirmar (CFOP/CSOSN/NCM/Anexo), e URLs da SEFAZ-PR com
   a data da conferência.

Não fazer: NFC-e, nota de serviço (NFS-e), IBS/CBS, Sicoob, mudar o app Android.

## 7. Mapa rápido do Klistocch (linhas em 2026-10-29)

O mapa de linhas é de 29/10/2026. Em 28/12/2026 a tela foi dividida em `web/partes/`: procure pelo nome da função.

`servidor/server.js`: cfg/salvarConfig 36–41 · db/aplicar 48–100 · backup 102–160 · segurança (`local`, `hostOk`, `origemOk`,
`bloqueado`, `autorizado`) 164–213 · recortes do campo 215–235 · arquivos 256–273 · Receita (`resumoNfe`, `salvarNfe`,
`consultarReceita`) 275–331 · banco (`resumoCobranca`, `salvarCobranca`, `verificarAuto`) 333–395 · rotas a partir de 398
(`/api/cobranca/*` 455–492, `/api/certificado` 494–518, `/api/arquivo` 520–553, `/api/notas/*` 555–575, `/api/nfe/*` 577–594,
`/api/all`/`changes`/`op` 595–626).

`servidor/`: `cobranca.js` (Asaas+Sicredi, `emitirBoleto`, `verificarPagamentos`, `liberarParcela`), `sicredi.js`, `notas.js`
(`lerNFe`, `guardarNota`, `vincular`, `precoDoItem`), `sefaz.js` (DF-e + ciência; a reescrever), `certificado.js`, `segredo.js`
(DPAPI), `cobranca-erro.js` (`ErroCobranca`).

`web/index.html`: utilidades 414–470 · controles/abas 482–505 · clientes 510–550 · projetos (`pcard` 570, `viewProjetos` 590,
`panelHTML` 661) · render/modal/toast 726–785 · modais 787–878 · campo 878–925 · formulários `sub*` 937–1004 · `act()` 1029
(switch de `data-action`) · submit dispatcher ~1118 (`{cliente:subCliente,…}`) · config (`viewConfig` 1248, banco 1280–1327,
backup 1328–1353, certificado 1354–1400, gcal 1401) · financeiro (`parcInfo` 1428, `payHTML` 1438, `finPanelHTML` 1447,
`cobrancaBtn` 1480, `cobrApi` 1488, `modalPagamentos` 1530, `subPagamentos` 1547, `modBtns` 1558) · agenda 1583–1740 ·
WhatsApp 1843–1907 · compras (`viewMateriais` 1926, `modalLigar` 1992, `importarXml` 2024) · custo (`lerOpenCutList` 2074,
`modalCusto` 2122, `custoDesenha` 2136, `subCusto` 2167) · arquivos 2197–2260 · Receita (`nfeCfgHTML` 2261) · `init` 2304.

`web/shim.js`: dados locais + fila, `KlNet.api/enviar/texto`, `arquivoUrl`, `blobUrl`. `web/demo-shim.js` + `tools/demo.js`:
demonstração. `tools/checar-tela.js`, `tools/fumaca.js`, `tools/teste-dpapi.js`, `tools/teste-assinatura.js` (a substituir).
