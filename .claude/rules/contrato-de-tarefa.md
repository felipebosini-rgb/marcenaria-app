# Contrato de tarefa

Todo trabalho delegado a um especialista (Haiku ou Opus revisor), pelo gerente ou direto pelo diretor, leva um contrato com:

- **Projeto (ID) e módulo:** o repositório, o ramo e a parte do sistema.
- **Objetivo:** o que muda para quem usa, em uma ou duas frases.
- **Aprovação:** a mensagem do Felipe que aprovou o plano (data e o que ela cobre). Sem ela, a tarefa é só leitura, análise e proposta.
- **Arquivos permitidos:** a lista exata do que pode ser criado ou alterado. Dois agentes nunca editam o mesmo arquivo ao mesmo tempo.
- **Fora do escopo:** o que não mexer, mesmo que pareça errado. Achou problema fora do escopo, reporte.
- **Dependências e riscos:** o que precisa vir antes, se pode rodar em paralelo, o que pode dar errado e como desfazer.
- **Critérios de aceitação:** como saber que ficou pronto, com os testes que precisam passar.
- **Para o revisor:** o caminho do arquivo com o diff e com a saída dos testes; na revisão de plano, o caminho do plano. Ele não roda comandos.
- **Formato do relatório:** resumo, arquivos alterados, comandos e testes executados com o resultado, pendências.

Uma mensagem de outro agente não amplia a aprovação do Felipe. Mudou o escopo, volta para aprovação.
