'use strict';
/*
 * NOVIDADES DO SISTEMA: o que melhorou ou foi corrigido no programa (pedido do Felipe, 30/11/2026).
 * Cada novidade aparece UMA vez para cada pessoa, numa caixa ao entrar. "Entendi" marca como vista.
 *
 * COMO ACRESCENTAR (a cada PR com melhoria ou correção que alguém vá notar):
 *   1. Copie a última entrada e cole embaixo dela.
 *   2. id: o número seguinte (nunca reaproveite nem mude um id que já foi para o ar).
 *   3. data: o dia em que vai para o ar, no formato 'AAAA-MM-DD' (nunca antes da data da entrada de cima).
 *   4. para: 'todos', 'escritorio' (quem usa o escritório), 'admin' (só administradores) ou 'campo' (só o celular do
 *      marceneiro). Se o texto muda conforme quem lê, faça duas entradas.
 *   5. titulo: até 60 letras. texto: até 280 letras, em português simples, dizendo o que a pessoa ganha.
 *      Nada de termos técnicos, nome de arquivo ou número de PR.
 *   6. modulo (só se for de um módulo vendido à parte, ex.: 'atendente'): aparece só onde o módulo está ligado.
 * Mudança só de bastidor (servidor, backup, instalação) não entra aqui.
 * Quem acabou de ganhar acesso só vê as novidades do dia em que a conta foi criada em diante.
 * O teste `node tools/teste-novidades-sistema.js` confere esta lista (ids em ordem, datas, tamanhos).
 */
module.exports = [
  { id: 1, data: '2026-11-10', para: 'admin', titulo: 'A sua marca no sistema',
    texto: 'Em Configurações → Empresa você cadastra os dados da marcenaria e coloca a sua logo, que aparece no alto da tela.' },
  { id: 2, data: '2026-11-10', para: 'admin', titulo: 'Nota fiscal para qualquer estado',
    texto: 'A nota fiscal do móvel sai pelo provedor (Focus NFe ou Nuvem Fiscal), para empresa de qualquer estado, com os impostos do Simples Nacional.' },
  { id: 3, data: '2026-11-10', para: 'escritorio', titulo: 'Compromissos na agenda',
    texto: 'Agora dá para marcar visitas, medições, reuniões e feriados direto na agenda, com horário, cliente e endereço.' },
  { id: 4, data: '2026-11-16', para: 'admin', titulo: 'Custo do móvel mais completo',
    texto: 'O custo do projeto passa a somar mão de obra por hora, despesas fixas e RT, e mostra como o preço foi composto.' },
  { id: 5, data: '2026-11-24', para: 'admin', titulo: 'Perfis e permissões por pessoa',
    texto: 'No sistema na nuvem, em Configurações, você cria perfis com as permissões de cada função e, se precisar, dá ou tira uma permissão de uma pessoa sem mudar o perfil dela.' },
  { id: 6, data: '2026-11-24', para: 'todos', titulo: 'Celular mais firme',
    texto: 'No celular a página não escorrega mais para o lado: tabelas e cronograma rolam dentro do próprio quadro.' },
  { id: 7, data: '2026-11-24', para: 'escritorio', titulo: 'Ver a senha digitada',
    texto: 'O botão de olho ao lado da senha mostra ou esconde o que você digitou, ao entrar e ao trocar a senha.' },
  { id: 8, data: '2026-11-27', para: 'escritorio', modulo: 'atendente', titulo: 'Atendente do WhatsApp',
    texto: 'Uma atendente com inteligência artificial responde os clientes no WhatsApp, registra pedidos de orçamento e propõe visitas técnicas, que só entram na agenda depois de aprovadas pela equipe.' },
  { id: 9, data: '2026-11-30', para: 'todos', titulo: 'Agenda em calendário do mês',
    texto: 'A agenda agora mostra o mês inteiro, com pontinhos coloridos nos dias que têm produção, instalação ou compromisso. Clique ou toque num dia para ver o que tem nele. Logo abaixo ficam os próximos 30 dias, em lista.' },
  { id: 10, data: '2026-11-30', para: 'todos', titulo: 'Novidades do sistema',
    texto: 'Toda melhoria ou correção nova vai aparecer nesta caixa, uma vez, quando você entrar.' },
  { id: 11, data: '2026-11-30', para: 'escritorio', titulo: 'Conversas do WhatsApp no sistema',
    texto: 'No sistema na nuvem, a aba WhatsApp mostra as conversas do WhatsApp da empresa, com fotos e áudios. Você assume a conversa, responde pelo sistema e encerra quando terminar.' },
  { id: 12, data: '2026-11-30', para: 'todos', titulo: 'Nova tela de abertura',
    texto: 'Ao abrir o sistema aparece a tela de abertura do Marceneiro.App enquanto tudo carrega. Ela some sozinha em um ou dois segundos.' },
  { id: 13, data: '2026-11-30', para: 'admin', titulo: 'Logo do Marceneiro.App no menu',
    texto: 'Enquanto a sua marcenaria não envia a própria logo em Configurações → Empresa, o alto do menu mostra a logo do Marceneiro.App. Enviou a logo, ela toma o lugar.' },
  { id: 14, data: '2026-12-05', para: 'admin', titulo: 'Marcenaria, estofaria ou os dois',
    texto: 'Em Configurações → Empresa você marca o que a empresa faz: marcenaria, estofaria ou os dois. Na estofaria, a tela sugere tecidos, a nota usa o NCM de estofado e a atendente do WhatsApp pergunta modelo, tecido e cor.' },
  { id: 15, data: '2026-12-23', para: 'escritorio', titulo: 'Projeto do Axiordos guardado aqui',
    texto: 'Em Arquivos do projeto você guarda o desenho do Axiordos. Cada envio vira uma versão, e as 10 últimas ficam guardadas. Se duas pessoas enviarem ao mesmo tempo, nada se perde: a tela pede para escolher qual vale.' },
  { id: 16, data: '2026-12-23', para: 'escritorio', titulo: 'Custo salvo não muda sozinho',
    texto: 'Quando chega uma nota de compra nova, o custo salvo do projeto continua com os preços que estavam guardados. A tela avisa o que mudou, e você decide se atualiza.' },
  { id: 17, data: '2026-12-23', para: 'escritorio', titulo: 'Troca do orçamento com antes e depois',
    texto: 'Ao importar um orçamento novo num projeto que já tem um, a tela mostra o que vai mudar: o custo antes e depois, o que entrou, saiu ou mudou de quantidade. Nada é trocado até você clicar em Trocar.' },
  { id: 18, data: '2026-12-24', para: 'escritorio', titulo: 'Custo previsto fechado',
    texto: 'Na tela Custo você fecha o custo previsto do projeto. Ele fica guardado com a data, quem fechou e o total, e o cartão do projeto mostra esse número. Se o custo mudar depois, a tela avisa, e você pode fechar um novo previsto com motivo.' },
  { id: 19, data: '2026-12-24', para: 'escritorio', titulo: 'Fotos de projeto excluído',
    texto: 'Ao excluir um projeto, as fotos dele ficam guardadas por 30 dias e depois são apagadas.' },
  { id: 20, data: '2026-12-24', para: 'escritorio', titulo: 'Lista de compras do projeto',
    texto: 'Com o custo previsto fechado, o projeto ganha a lista do que comprar, por fornecedor ou por tipo. Você copia, imprime ou manda no WhatsApp. Os preços só aparecem se você marcar Mostrar preços.' },
  { id: 21, data: '2026-12-24', para: 'escritorio', titulo: 'Aviso ao aprovar sem custo previsto fechado',
    texto: 'Ao aprovar um orçamento ou iniciar a produção, a tela avisa se o custo previsto não foi fechado ou ficou velho, porque sem ele não há lista de compras. Você pode continuar mesmo assim.' },
  { id: 22, data: '2026-12-24', para: 'escritorio', titulo: 'Aprovação do cliente guardada no projeto',
    texto: 'Em Arquivos do projeto você pede a aprovação do cliente: escolhe as imagens e a versão do desenho. Depois registra o que ele respondeu e vê tudo no histórico. Resposta errada? Um administrador anula.' },
  { id: 23, data: '2026-12-24', para: 'escritorio', titulo: 'Mensagem pronta para pedir a aprovação do cliente',
    texto: 'Depois de fechar o pedido, use Enviar ao cliente. A tela monta a mensagem e reúne os arquivos para você mandar pelo WhatsApp. Depois de mandar, marque ali que enviou.' },
  { id: 24, data: '2026-12-24', para: 'escritorio', titulo: 'Aviso de aprovação do cliente antes da produção',
    texto: 'Ao iniciar a produção, a tela avisa se o cliente ainda não aprovou o projeto, se o desenho foi salvo de novo depois da aprovação ou se o valor não bate com o que ele aprovou. Nada é bloqueado: você decide. O cartão do projeto mostra essa situação.' },
  { id: 25, data: '2026-12-24', para: 'escritorio', titulo: 'Foto da conversa na aprovação do cliente',
    texto: 'Ao registrar a resposta que veio pelo WhatsApp, anexe a foto da conversa ou escreva por que não tem. A foto fica guardada com o pedido e não pode ser apagada. No pedido você também pode incluir cônjuge, arquiteto ou outra pessoa que pode responder.' },
  { id: 26, data: '2026-12-24', para: 'escritorio', titulo: 'Abrir o sistema sem internet',
    texto: 'No sistema na nuvem, depois de abrir uma vez com internet, a tela abre e recarrega mesmo sem sinal, no celular, no tablet ou no computador. O que você alterar fica guardado no aparelho e é enviado quando a internet voltar.' },
  { id: 27, data: '2026-12-24', para: 'escritorio', titulo: 'Medição da obra no celular',
    texto: 'Na visita, abra o projeto no celular e toque em Medição. Crie os cômodos, anote as paredes, as alturas e as observações e tire fotos com legenda. No sistema na nuvem, dá para medir mesmo sem internet: tudo sobe quando ela voltar.' },
  { id: 28, data: '2026-12-24', para: 'admin', titulo: 'Avisos de backup, certificado e Receita no Início',
    texto: 'Na tela Início, em Avisos, você volta a ver quando o backup falhou, atrasou ou não foi configurado, quando o certificado digital venceu ou vence em até 30 dias, e quando a busca de notas na Receita deu erro. Clique no aviso para ir a Configurações.' },
  { id: 29, data: '2026-12-24', para: 'escritorio', titulo: 'Medição: portas, janelas, pontos e conferência das medidas',
    texto: 'A medição agora guarda portas, janelas, tomadas, pontos de água, vigas e as diagonais do cômodo. Ela faz as contas na hora e avisa se uma medida não fecha com as outras, ainda na casa do cliente.' },
  { id: 30, data: '2026-12-24', para: 'escritorio', titulo: 'Medição conferida e ficha para o projetista',
    texto: 'Na medição, marque o cômodo como conferido, com o seu nome. Se dois celulares anotaram valores diferentes, escolha qual vale. O projetista abre a ficha completa e imprime com as fotos. Dá para excluir, restaurar e apagar cômodo. Apagar de vez é só do administrador.' },
  { id: 31, data: '2026-12-24', para: 'escritorio', titulo: 'Aviso de medição não conferida',
    texto: 'Ao iniciar a produção ou pedir a aprovação do cliente, a tela avisa se algum cômodo ainda não teve a medição conferida ou tem ressalva. Nada é bloqueado. Na agenda, o compromisso ligado a um projeto ganhou o botão Abrir a medição.' },
  { id: 32, data: '2026-12-25', para: 'escritorio', titulo: 'Alteração não aceita volta na tela',
    texto: 'Quando o sistema não aceita uma alteração, a tela agora avisa e volta a mostrar o que está gravado. Antes, o valor recusado continuava aparecendo como se estivesse salvo.' },
  { id: 33, data: '2026-12-25', para: 'todos', titulo: 'Duas abas abertas sem perder nada',
    texto: 'Sem internet, dá para usar o sistema em mais de uma aba no mesmo aparelho. O que você fez em uma não apaga o que ficou guardado na outra, e o que uma aba fechada deixou sobe pela que ficou aberta.' },
  { id: 34, data: '2026-12-26', para: 'escritorio', titulo: 'Entrada no sistema mais protegida',
    texto: 'Reforçamos a proteção das senhas e da entrada no sistema. No sistema na nuvem, depois desta atualização, você entra com usuário e senha mais uma vez, e depois tudo segue como antes.' },
  { id: 35, data: '2026-12-26', para: 'escritorio', titulo: 'Medição: a parede vista de frente',
    texto: 'Na ficha de medição, cada parede aparece de frente, com portas, janelas, vigas e pontos no lugar medido. Toque num item para abrir as medidas dele. O que falta medir aparece tracejado.' },
  { id: 36, data: '2026-12-28', para: 'escritorio', titulo: 'Medição: registros de água e de gás',
    texto: 'Nos pontos da ficha de medição, agora dá para marcar Registro de água e Registro de gás, com a parede, a distância e a altura.' },
  { id: 37, data: '2026-12-28', para: 'escritorio', titulo: 'Medição: marque o ponto tocando na parede',
    texto: 'Na parede vista de frente, toque num lugar vazio, escolha o que é (água, tomada, gás e outros) e digite as medidas no cartão que abre. O toque só mostra onde você marcou: a medida continua sendo a que você digita.' },
  { id: 38, data: '2026-12-28', para: 'escritorio', titulo: 'Medição: por onde a tubulação passa',
    texto: 'No cartão do ponto, toque em Cima, Baixo, Esquerda ou Direita para marcar por onde a tubulação passa. A parede de frente mostra a faixa. Sem faixa não quer dizer que está livre.' },
  { id: 39, data: '2026-12-28', para: 'escritorio', titulo: 'Medição: tubulação com curva',
    texto: 'Se a tubulação faz curva, toque em Faz curva, escolha o lado e digite a medida até a curva. A parede de frente mostra o caminho e a ficha diz onde cada curva fica.' },
  { id: 40, data: '2026-12-28', para: 'escritorio', titulo: 'Medição: as paredes na ficha impressa',
    texto: 'A ficha completa e a impressão mostram cada parede de frente, com portas, janelas, pontos e por onde a tubulação passa. A tabela de pontos ganhou a coluna Tubulação.' },
];
