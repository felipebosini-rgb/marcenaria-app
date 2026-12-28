# Marcenaria App

Gestão para marcenarias: clientes, projetos, agenda, materiais, custo, financeiro, boleto, NF-e, WhatsApp e o modo campo no celular. Nasceu do Klistocch e ainda traz o nome dele no código. Será vendido para várias marcenarias: nada pode ficar fixo para uma empresa, uma cidade ou um estado. Tudo em português.

## Como o trabalho anda

- Equipe e papéis: `.claude/rules/hierarchy.md`. Contrato de cada tarefa: `.claude/rules/contrato-de-tarefa.md`. Exceção que o Felipe der para uma frente específica vale sobre a tabela; cite a mensagem e a data.
- **Mescla (liberada pelo Felipe em 22/12/2026, igual ao `moveis-cad`, inclusive dinheiro e fiscal):** dentro do plano ou do pedido que ele aprovou, a thread cria a branch, edita, faz commit e push, abre o PR e o mescla (squash) sem perguntar, quando o Opus já revisou, as correções foram aplicadas e os testes locais passaram. Depois, avise que mesclou. É a aprovação que o `security.md` pede. PR que diz "só com o ok do Felipe" espera o ok.
- Continuam precisando do ok dele: o plano de funcionalidade nova, antes de programar; colocar no ar; mexer em dado de produção; dependência nova; permissões; mudar o escopo; e tudo o que esta página não libera. Pergunte por card de decisão, porque ele acompanha pelo celular.
- **Issue `main vermelha`** (o GitHub abre sozinho quando o fluxo `Testes` falha na `main`): veja se há alguma aberta antes de começar tarefa nova (`gh api 'repos/felipebosini-rgb/marcenaria-app/issues?labels=main-vermelha&state=open'`), e quem for cuidar comenta nela. Só feche com a correção mesclada ou com a causa escrita. Teste que falhou e depois passou sem ninguém mexer é defeito, não azar.
- **Limite de tamanho** (`servidor/`, `nuvem/` e `web/`, sem os testes): arquivo novo até 800 linhas e função até 200. O que já passava tem teto próprio em `tools/limites-tamanho.txt`, que só desce. Passou: mova código para um arquivo próprio, sem misturar com mudança de comportamento. Teto não sobe sem o ok do Felipe. Confira com `node tools/limite-tamanho.js`.
- PR com melhoria ou correção que alguém vá notar acrescenta uma entrada em `servidor/novidades-sistema-lista.js` (instruções no topo do arquivo). Bastidor não entra.

## Testar

Node 22.18 ou mais novo, sem instalar pacote nenhum. No Linux, instale `libxml2-utils`, `zip` e `openssl`.

Antes de mesclar, rode aqui todos os comandos do job `servidor` de `.github/workflows/testes.yml` e escreva no PR o resultado. O GitHub Actions roda esse job e o `fumaca-nuvem.sh` em ARM64, a cada PR e a cada mescla (menos quando só muda `.md`), mas sem Playwright: verde lá não prova a tela. Não precisa esperar por ele para mesclar; depois, confira o resultado na `main`: se ficar vermelha, corrigir vem antes da próxima tarefa. Mexeu em `nuvem/`: rode também `bash tools/fumaca-nuvem.sh` (precisa de Docker; em máquina Intel/AMD, com `KLISTOCCH_PLATAFORMA=linux/amd64` na frente), ou diga que não rodou. Mexeu em `web/`: rode também os `tools/teste-*-tela.js`, que não estão no job. Eles e o `teste-whatsapp-telas.js` precisam do Playwright: sem ele escrevem NÃO EXECUTADO e saem com 0, então leia a saída.

Nunca apague, ignore ou afrouxe um teste para ele passar.

## Onde fica cada coisa

- `web/index.html`: a tela. Um trecho pode ficar em `web/partes/`, no lugar da linha `/*@@PARTE nome@@*/`; o servidor monta a página inteira (`servidor/tela.js`), e teste ou ferramenta lê por `tela.ler`, nunca do disco. `web/shim.js`: grava no servidor e guarda a fila sem internet. `web/sw.js`: só guarda a tela, nunca dados.
- `servidor/server.js`: rotas e gravação. Um arquivo por assunto ao lado dele (`financeiro.js`, `cobranca.js`, `notas.js`, `emissao-api.js`, `whatsapp/`).
- `servidor/fiscal/`: motor fiscal em TypeScript. `nuvem/`: Docker e Caddy. `docs/`: planos e regras; leia o do assunto antes de mexer.

## Regras que protegem o dinheiro e os dados

- **Dinheiro: confira a unidade antes de mexer.** O que está gravado hoje (valor do projeto, `parcelas`, `contasPagar`, `notas`) fica em **reais com 2 casas**. Não troque a unidade de um campo existente: 150000 gravado como centavos seria lido como R$ 150.000,00 em vez de R$ 1.500,00. Conta nova (soma, rateio, porcentagem) se faz em centavos inteiros, com `servidor/dinheiro.js` ou, em nota e imposto, com as funções de `servidor/fiscal-regras.js`, e volta para reais ao gravar. Só as coleções novas do financeiro planejado nascem em centavos (`docs/PROJETO-FINANCEIRO-MULTIEMPRESA.md`).
- **Toda gravação nas coleções (`db.cols`) passa por `aplicar`**, ou por `aplicarVarios` quando duas mudanças precisam valer juntas (`server.js`): elas escrevem no diário em disco antes de mudar a memória. Mudar `db` direto perde dado se o servidor cair. Configuração vai por `salvarConfig`.
- **Operação repetida não pode valer duas vezes.** Em `/api/op`, cada alteração leva uma chave (`X-Op`, ou `?xop=` no app Android) e o servidor devolve a resposta guardada. Boleto e nota têm trava e referência próprias (`cobranca.js`, `emissor.js`). Rota nova que mexa em dinheiro precisa da sua proteção.
- **A tela ajuda, o servidor decide.** Regra nova de valor ou permissão é conferida no servidor. Não suponha que já é: `/api/op` confere permissão, versão e boleto ativo, mas aceita qualquer valor.
- **Coleção nova** precisa de regra em `servidor/vista.js` dizendo quem vê, mesmo que sejam todos: sem regra, ninguém vê, e `tools/teste-colecoes.js` falha. **Campo novo com dado sensível** também precisa de recorte ali, e esse nenhum teste acusa. Coleção nova entra em `COLS` no `server.js` e, se a tela a usa, no `shim.js`; e em `SO_SERVIDOR` se a tela não puder gravar.
- Imposto e regra fiscal só mudam com a fonte citada e com teste. Dúvida de contador vira pergunta, não palpite.
- **Custo previsto fechado:** o previsto só nasce pela rota `/api/custo/fechar`, e a conta é refeita no servidor (`servidor/custo-previsto.js`); a tela não grava `custosPrevistos`.
- **Aprovação do cliente (no código, `aceite`):** só nasce e muda pelas rotas `/api/aceite` (`servidor/aceite.js`); os arquivos e a versão do desenho do pedido não podem ser apagados. Não confundir com `aprovacoes`, que são da atendente.
- **Ficha de medição (`medicoes`):** grava por `/api/op`, conferida por `servidor/medicao.js`, em milímetros inteiros; o servidor não recusa medida por ser estranha nem por conflito, porque a fila do celular descarta o que é recusado.
- Senha e chave ficam cifradas por `servidor/segredo.js`, **mas só os campos listados em `caminhos()`**: credencial nova entra lá e em `tools/teste-regressao-segredo.js`. Nunca imprima, nem em log de erro. Não leia `.env`, `servidor/config.json` nem `servidor/dados/`.
- **O repositório é público desde 24/12/2026, e os PRs também.** Segredo, arquivo de cliente e dado pessoal de cliente ou de terceiro (nome, telefone, CPF, foto, nota de verdade) nunca entram no Git nem no texto do PR, nem em exemplo de teste: use dado inventado. Apagar depois não resolve, porque o histórico guarda. Confira o `git status` antes do commit.
- O orçamento do Axiordos Arq chega por CSV. `tools/fixtures/axiordos-orcamento.csv` é cópia byte a byte de `crates/fabricacao/tests/dados/orcamento.csv`, do repositório `moveis-cad`. O formato nasce lá: mudou lá, copie para cá e rode `node tools/teste-contrato-axiordos.js`.
