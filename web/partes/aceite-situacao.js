/* ----- aprovação do cliente (contrato 1b; servidor: servidor/aceite.js, rotas /api/aceite) ----- */
/*@@ACEITE-INICIO@@ funções puras da aprovação: sem DOM. tools/teste-aceite-avisos.js roda este trecho fora do navegador (usa pad) */
var ACEITE_BRL=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
// o pedido que vale: o de maior número que não está cancelado nem anulado (L já vem do maior para o menor)
function aceiteVale(L){for(var i=0;i<L.length;i++){var e=L[i].estado;if(e==='aberto'||e==='aprovado'||e==='mudanca')return L[i]}return null}
function aceiteRespondeuEm(d){return (d&&d.resposta||{}).respondeuEm}
function aceiteDM(iso){if(!iso)return '-';var d=new Date(iso);return isNaN(d.getTime())?'-':pad(d.getDate())+'/'+pad(d.getMonth()+1)}
function aceiteDMHM(iso){if(!iso)return '-';var d=new Date(iso);return isNaN(d.getTime())?'-':pad(d.getDate())+'/'+pad(d.getMonth()+1)+' às '+pad(d.getHours())+':'+pad(d.getMinutes())}
function aceiteDiaISO(iso){if(!iso)return '';var d=new Date(iso);return isNaN(d.getTime())?'':d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())}
function aceiteTempo(iso){return iso?new Date(iso).getTime():NaN}
function aceiteNum(d){return d&&d.n!=null?String(d.n):'-'}
function aceiteNumero(v){return typeof v==='number'&&isFinite(v)}
function aceiteReais(v){return ACEITE_BRL.format(v).replace(/\u00a0/g,' ')}
// situação da aprovação para os avisos da produção, o selo do cartão e o banner do Axiordos.
// lista: pedidos do projeto; projeto: o projeto (valor); ax: documento do Axiordos ou null.
// devolve {selo, linhas:[{id, txt, ok}], desenhoOutro}. ids: 'aceite', 'aceite-valor', 'aceite-paralelas'.
function aceiteSituacao(lista,projeto,ax){
  var p=projeto&&typeof projeto==='object'?projeto:{},doc=ax&&typeof ax==='object'?ax:null;
  var L=(Array.isArray(lista)?lista:[]).filter(function(d){return d&&typeof d==='object'}).sort(function(a,b){return (Number(b.n)||0)-(Number(a.n)||0)});
  var vers=doc&&Array.isArray(doc.versoes)?doc.versoes.filter(function(x){return x&&typeof x==='object'}):[];
  var atualId=doc&&doc.atual?doc.atual:'',atual=atualId?(vers.find(function(x){return x.id===atualId})||null):null;
  var v=aceiteVale(L),apr=L.filter(function(d){return d.estado==='aprovado'}),linhas=[],selo=null,desenhoOutro=false,valorOutro=false;
  var ultAprov=apr.length?' O último aprovado é o nº '+aceiteNum(apr[0])+'.':'';
  if(!v)linhas.push({id:'aceite',txt:'Não há aprovação do cliente registrada.',ok:false});
  else if(v.estado==='aberto'){
    linhas.push({id:'aceite',txt:'O pedido nº '+aceiteNum(v)+' ainda não foi respondido.'+ultAprov,ok:false});
    selo={cor:'warn',txt:'Aguardando cliente'};
  }
  else if(v.estado==='mudanca'){
    linhas.push({id:'aceite',txt:'O cliente pediu mudança no pedido nº '+aceiteNum(v)+'.'+(apr.length?ultAprov:' Não há pedido aprovado.'),ok:false});
    selo={cor:'warn',txt:'Cliente pediu mudança'};
  }
  else {
    var des=v.desenho&&typeof v.desenho==='object'?v.desenho:null,ap='Aprovado pelo cliente em '+aceiteDM(aceiteRespondeuEm(v))+', pedido nº '+aceiteNum(v);
    var mesmo=!!des&&!!((des.versao&&atualId&&des.versao===atualId)||(atual&&((des.idGravacao&&des.idGravacao===atual.idGravacao)||(des.sha256&&des.sha256===atual.sha256))));
    if(!des)linhas.push({id:'aceite',txt:ap+', sem desenho do Axiordos. O sistema não consegue conferir a versão.',ok:false});
    else if(mesmo)linhas.push({id:'aceite',txt:ap+'. O desenho é o mesmo.',ok:true});
    else if(!atual){
      desenhoOutro=true;
      linhas.push({id:'aceite',txt:'O desenho aprovado não é mais o atual do projeto. Confira qual vai para a produção.',ok:false});
    }
    else {
      // datas = enviadoEm; no mesmo dia, as duas saem com a hora. Ordem: outro projeto do Axiordos (idProjeto das duas versões, não vazios) vale antes.
      // Datas ausentes, inválidas ou empatadas não dão ordem: saem na frase genérica. Só com as duas válidas e diferentes: "mais antigo"; "salvo de novo" se a atual foi enviada depois da resposta do cliente; senão, "mais novo".
      desenhoOutro=true;
      var dAp=des.enviadoEm,dAt=atual.enviadoEm,mesmoDia=aceiteDiaISO(dAp)!==''&&aceiteDiaISO(dAp)===aceiteDiaISO(dAt);
      var f=mesmoDia?aceiteDMHM:aceiteDM,A=f(dAp),B=f(dAt),verAp=des.versao?vers.find(function(x){return x.id===des.versao})||null:null;
      var idAp=verAp&&verAp.idProjeto?String(verAp.idProjeto):'',idAt=atual.idProjeto?String(atual.idProjeto):'',txtDes;
      var tAp=aceiteTempo(dAp),tAt=aceiteTempo(dAt);
      if(idAp&&idAt&&idAp!==idAt)txtDes='O desenho atual é outro projeto do Axiordos (aprovado: o de '+A+'; atual: o de '+B+'). Confira qual vai para a produção.';
      else if(!aceiteNumero(tAp)||!aceiteNumero(tAt)||tAt===tAp)txtDes='O desenho atual é diferente do aprovado. Confira qual vai para a produção.';
      else if(tAt<tAp)txtDes='O desenho que vale hoje é mais antigo que o aprovado (aprovado: o de '+A+'; atual: o de '+B+'). Confira qual vai para a produção.';
      else if(tAt>aceiteTempo(aceiteRespondeuEm(v)))txtDes='O desenho foi salvo de novo depois da aprovação (aprovado: o de '+A+'; atual: o de '+B+'). Confira se algo que o cliente viu mudou.';
      else txtDes='O desenho atual é mais novo que o aprovado (aprovado: o de '+A+'; atual: o de '+B+'). Confira se algo que o cliente viu mudou.';
      linhas.push({id:'aceite',txt:txtDes,ok:false});
    }
    if(v.resposta&&v.resposta.foraDaLista&&linhas.length)linhas[0].txt+=' Quem respondeu não estava na lista do pedido.';
    if(aceiteNumero(v.valor)&&aceiteNumero(p.valor)&&Math.round(v.valor*100)!==Math.round(p.valor*100)){
      valorOutro=true;
      linhas.push({id:'aceite-valor',txt:'O cliente aprovou '+aceiteReais(v.valor)+' e o projeto está em '+aceiteReais(p.valor)+'.',ok:false});
    }
    selo=desenhoOutro||valorOutro?{cor:'warn',txt:'Aprovado pelo cliente: conferir'}:{cor:'ok',txt:'Aprovado pelo cliente'};
  }
  var par=vers.filter(function(x){return x.paralela===true&&(!atualId||x.id!==atualId)}),total=par.length+(atual?1:0);
  if(par.length&&total>=2)linhas.push({id:'aceite-paralelas',txt:total===2?'Há duas versões do desenho esperando escolha.':'Há '+total+' versões do desenho esperando escolha.',ok:false});
  return {selo:selo,linhas:linhas,desenhoOutro:desenhoOutro};
}
/*@@ACEITE-FIM@@*/
// as duas listas (aprovações e Axiordos) foram lidas com sucesso: sem isso, a lista vazia não pode virar "Não há aprovação"
// (na falha de leitura, sub() marca o ready e a lista fica sem array; com a cópia guardada e sem a resposta do servidor, S.lida fica falso)
// Enquanto este aparelho nunca recebeu a lista completa do servidor (primeira abertura, ou cópia antiga sem a coleção), a caixa e o selo não falam da aprovação. Sem conexão, com cópia completa, valem os dados da última vez que o aparelho conversou com o servidor.
function aceiteLeu(){return !!S.ready&&!!S.ready.aceitesCliente&&!!S.ready.axiordosProjetos&&!!S.lida&&!!S.lida.aceitesCliente&&!!S.lida.axiordosProjetos&&Array.isArray(S.aceitesCliente)&&Array.isArray(S.axiordosProjetos)}
// caixa "Antes de iniciar a produção": linhas da aprovação (sem a lista carregada, não sai nada)
function aceiteAvisos(p){
  if(!p||!p.id||window.KL_CAMPO||!aceiteLeu())return [];
  var sit=aceiteSituacao(aceiteDoProjeto(p.id),p,axDoc(p.id)),botao=false;
  return sit.linhas.map(function(l){
    var x={id:l.id,txt:l.txt,ok:l.ok};
    if(!l.ok&&!botao){x.acao='aviso-aceite';x.rotulo='Abrir Arquivos';botao=true}
    return x;
  });
}
// banner do quadro do Axiordos: o pedido que vale está aprovado com outro desenho (a mesma frase da tabela)
function aceiteBannerDesenho(p,doc){
  if(!p||!p.id||window.KL_CAMPO||!aceiteLeu())return '';
  var sit=aceiteSituacao(aceiteDoProjeto(p.id),p,doc);
  var l=sit.desenhoOutro?sit.linhas.filter(function(x){return x.id==='aceite'})[0]:null;
  return l?'<div class="banner warn" data-aceite-desenho>'+esc(l.txt)+'</div>':'';
}
// mapa por projeto, refeito só quando a lista de pedidos ou dos documentos do Axiordos muda (não varre a coleção a cada cartão)
var ACEITE_MAPA={lista:undefined,ax:undefined,mapa:null};
function aceiteMapa(){
  var L=S.aceitesCliente,X=S.axiordosProjetos;
  if(ACEITE_MAPA.mapa&&ACEITE_MAPA.lista===L&&ACEITE_MAPA.ax===X)return ACEITE_MAPA.mapa;
  var mapa={pedidos:{},docs:{}};
  (Array.isArray(L)?L:[]).forEach(function(d){if(d&&typeof d==='object'&&d.projetoId)(mapa.pedidos[d.projetoId]=mapa.pedidos[d.projetoId]||[]).push(d)});
  (Array.isArray(X)?X:[]).forEach(function(d){if(d&&typeof d==='object'&&d.id&&!mapa.docs[d.id])mapa.docs[d.id]=d});
  ACEITE_MAPA={lista:L,ax:X,mapa:mapa};
  return mapa;
}
// selo do cartão do projeto (orçamento, produção, instalação); sem a lista carregada, não sai selo
function aceiteSeloDoCartao(p){
  if(!p||!p.id||window.KL_CAMPO||!aceiteLeu())return null;
  var m=aceiteMapa();
  return aceiteSituacao(m.pedidos[p.id]||[],p,m.docs[p.id]||null).selo;
}
var AJ=null; // janela "Pedir aprovação" aberta, ou null
var ACEITE_ARQ_TIPOS=/^(pdf|jpg|jpeg|png|webp)$/;
var ACEITE_MIME_EXT={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'}; // sem extensão conhecida, o tipo do arquivo diz qual é
var ACEITE_VINCULO={cliente:'cliente',conjuge:'cônjuge',arquiteto:'arquiteto',outro:'outro'};
var ACEITE_VINC_PESSOA={conjuge:'Cônjuge',arquiteto:'Arquiteto',outro:'Outro'};
var ACEITE_PESSOAS_MAX=3; // pessoas além do cliente num pedido
var ACEITE_CANAL={whatsapp:'WhatsApp',pessoalmente:'pessoalmente',telefone:'telefone',email:'e-mail',outro:'outro'};
var ACEITE_ESTADO={aberto:'aguardando resposta',aprovado:'aprovado pelo cliente',mudanca:'cliente pediu mudança',cancelado:'cancelado',anulado:'resposta anulada'};
var ACEITE_SEM_CONEXAO='Sem conexão com o servidor. Isto só funciona com conexão.';
var ACEITE_SEM_RESPOSTA='Sem resposta do servidor. Clique de novo: não fecha duas vezes.';
var ACEITE_SEM_RESPOSTA_GRAVA='Sem resposta do servidor. Clique de novo: não grava duas vezes.';
var ACEITE_SEM_CONFIRMA='Não deu para confirmar se foi gravado. Abra os arquivos do projeto e confira.';
var ACEITE_ESPERA_MS=8000; // quanto a janela espera o dado novo depois de um 409
function aceiteOnline(){return !!(window.KlNet&&window.KlNet.online&&window.KlNet.online())}
function aceiteLista(){return Array.isArray(S.aceitesCliente)?S.aceitesCliente:[]}
// pedidos do projeto, do maior número para o menor
function aceiteDoProjeto(pid){return aceiteLista().filter(function(d){return d&&d.projetoId===pid}).sort(function(a,b){return b.n-a.n})}
// o último pedido não cancelado (o anulado conta): é o que o servidor confere ao fechar e o único que aceita a resposta certa
function aceiteUltimo(L){for(var i=0;i<L.length;i++)if(L[i].estado!=='cancelado')return L[i];return null}
function aceiteVersoes(pid){var ax=axDoc(pid);return ax&&Array.isArray(ax.versoes)?ax.versoes.filter(function(v){return v&&typeof v==='object'}):[]}
function aceiteElegiveis(p){return (p.arquivos||[]).filter(function(a){return a&&ACEITE_ARQ_TIPOS.test(a.tipo)})}
function aceiteValorOk(p){return typeof p.valor==='number'&&isFinite(p.valor)&&p.valor>0}
// o anexo que está em algum pedido do projeto (qualquer estado): o de maior número
function aceiteDoArquivo(pid,arqId){var m=null;aceiteLista().forEach(function(d){if(d&&d.projetoId===pid&&Array.isArray(d.arquivos)&&d.arquivos.some(function(a){return a&&a.id===arqId})&&(!m||d.n>m.n))m=d});return m}
function aceiteNoPedido(pid,arqId){var d=aceiteDoArquivo(pid,arqId);return d?'<span class="small muted">'+esc('No pedido nº '+d.n)+'</span>':''}
// o que a tela viu no último pedido, na versão atual e no valor (quando a janela abriu; o servidor confere)
function aceiteVistos(pid){
  var u=aceiteUltimo(aceiteDoProjeto(pid)),p=projById(pid)||{},ax=axDoc(pid)||{};
  return {ultimoVisto:u?{id:u.id,estado:u.estado}:null,atualVista:ax.atual||'',valorVisto:typeof p.valor==='number'&&isFinite(p.valor)?p.valor:null};
}
// linhas da situação do projeto, pelo pedido que vale
function aceiteLinhas(L){
  var v=aceiteVale(L),apr=L.filter(function(d){return d.estado==='aprovado'});
  if(!v)return ['O cliente ainda não aprovou este projeto.'];
  if(v.estado==='aberto'){
    var en=aceiteEnvios(v),t=en.length?['Pedido nº '+v.n+' enviado em '+aceiteDMHM(en[en.length-1].em)+', aguardando resposta.']:['Pedido nº '+v.n+' aguardando resposta, fechado em '+aceiteDMHM(v.criadoEm)+' por '+(v.criadoPor||'-')+'. Ainda não foi marcado como enviado.'];
    if(apr.length)t.push('Aprovado antes: pedido nº '+apr[0].n+', em '+aceiteDM(aceiteRespondeuEm(apr[0]))+'.');
    return t;
  }
  if(v.estado==='aprovado')return ['Aprovado pelo cliente em '+aceiteDM(aceiteRespondeuEm(v))+', pedido nº '+v.n+'.'];
  var m=['O cliente pediu mudança no pedido nº '+v.n+'.'];
  if(apr.length)m.push('O último aprovado é o nº '+apr[0].n+'.');
  return m;
}
function aceiteBotao(acao,d,rotulo,off){return '<button class="btn sm" data-action="'+acao+'" data-id="'+esc(d.id)+'" data-v="'+(Number(d.v)||0)+'"'+off+'>'+rotulo+'</button>'}
// bloco "Aprovação do cliente" da janela de arquivos; sem a conexão, os botões ficam desligados
function aceiteMiolo(p){
  var L=aceiteDoProjeto(p.id),v=aceiteVale(L),u=aceiteUltimo(L),on=aceiteOnline(),off=on?'':' disabled',
      anular=!naNuvem()||S.admin===true,h='<h3>Aprovação do cliente</h3>';
  h+='<p>'+aceiteLinhas(L).map(esc).join('<br>')+'</p>';
  var b='';
  if(S.canWrite){
    var ab=aceiteAbertoDo(L);if(ab){b+='<button class="btn sm'+(aceiteEnvios(ab).length?'':' primary')+'" data-action="aceite-enviar" data-id="'+esc(ab.id)+'"'+off+'>Enviar ao cliente</button>';b+='<button class="btn sm" data-action="aceite-pedir" data-p="'+esc(p.id)+'"'+off+'>Fechar outro pedido</button>'}else b+='<button class="btn sm primary" data-action="aceite-pedir" data-p="'+esc(p.id)+'"'+off+'>'+(u?'Fechar outro pedido':'Pedir aprovação')+'</button>';
    if(v&&v.estado==='aberto'){b+=aceiteBotao('aceite-responder',v,'Registrar resposta',off);b+=aceiteBotao('aceite-cancelar',v,'Cancelar pedido',off)}
    if(v&&(v.estado==='aprovado'||v.estado==='mudanca')&&anular)b+=aceiteBotao('aceite-anular',v,'Anular resposta',off);
    if(u&&u.estado==='anulado')b+=aceiteBotao('aceite-responder',u,'Registrar a resposta certa',off);
  }
  h+='<div class="card-actions">'+b+'</div>';
  if(S.canWrite&&!on)h+='<p class="small">'+esc(ACEITE_SEM_CONEXAO)+'</p>';
  if(L.length)h+='<details><summary>Histórico ('+L.length+')</summary>'+L.map(function(d){return aceiteHistorico(d)}).join('')+'</details>';
  return h;
}
function aceiteQuadro(p){return window.KL_CAMPO?'':'<div id="aceite-quadro" data-p="'+esc(p.id)+'">'+aceiteMiolo(p)+'</div>'}
// redesenha só o bloco (a janela de arquivos continua aberta e a <details> fica como estava)
function aceiteRedesenha(){
  var q=$('#aceite-quadro');if(!q)return;
  var p=projById(q.dataset.p);if(!p)return;
  var det=q.querySelector('details'),aberto=!!(det&&det.open);
  q.innerHTML=aceiteMiolo(p);
  var novo=q.querySelector('details');if(novo&&aberto)novo.open=true;
}
// um pedido no histórico: número, estado, quem fechou, arquivos, desenho, valor e resposta
function aceiteHistorico(d){
  var h='<div class="pl"><div class="pl-t"><b>'+esc('Pedido nº '+d.n+' · '+(ACEITE_ESTADO[d.estado]||d.estado))+'</b>'+
    '<div class="small muted">'+esc('Fechado em '+axData(d.criadoEm)+(d.criadoPor?' por '+d.criadoPor:''))+'</div>';
  aceiteEnvios(d).forEach(function(x){h+='<div class="small">'+esc(avEnvioTxt(x))+'</div>'});
  var arqs=Array.isArray(d.arquivos)?d.arquivos:[];
  h+='<div class="small">'+(arqs.length?'Arquivos: '+arqs.map(function(a){return esc(a.nome)+' <a class="btn sm" href="'+esc(window.arquivoUrl(a.id,a.nome))+'" target="_blank" rel="noopener">Ver</a>'}).join(' · '):'Sem arquivos')+'</div>';
  h+='<div class="small">'+(d.desenho?esc('Desenho: versão enviada em '+axData(d.desenho.enviadoEm)):'Sem desenho')+'</div>';
  h+='<div class="small">'+(typeof d.valor==='number'?esc('Valor mostrado: '+money(d.valor)):'Valor não mostrado')+'</div>';
  var pes=aceitePessoasFrase(d.pessoas,fmtTel);
  if(pes)h+='<div class="small">'+esc('Também podem responder: ')+pes+'</div>';
  if(d.resposta){
    var r=d.resposta;
    h+='<div class="small">'+esc('Resposta: '+(r.quem||'-')+' ('+(ACEITE_VINCULO[r.vinculo]||r.vinculo||'-')+'), por '+(ACEITE_CANAL[r.canal]||r.canal||'-')+', em '+axData(r.respondeuEm)+'. Registrada por '+(r.registradoPor||'-')+' em '+axData(r.registradoEm)+'.')+'</div>';
    if(r.transcrito)h+='<div class="small">'+esc('Transcrito por '+(r.registradoPor||'-'))+'</div>';
    if(r.foraDaLista)h+='<div class="small">Fora da lista do pedido.</div>';
    if(r.textoCliente)h+='<div class="small">'+esc('"'+r.textoCliente+'"')+'</div>';
    h+=aceiteFotoLinhaHTML(r);
  }
  if(d.cancelado)h+='<div class="small">'+esc('Cancelado em '+axData(d.cancelado.em)+(d.cancelado.por?' por '+d.cancelado.por:'')+': '+(d.cancelado.motivo||''))+'</div>';
  if(d.anulado)h+='<div class="small">'+esc('Resposta anulada em '+axData(d.anulado.em)+(d.anulado.por?' por '+d.anulado.por:'')+': '+(d.anulado.motivo||''))+'</div>';
  (Array.isArray(d.respostasAnuladas)?d.respostasAnuladas:[]).forEach(function(x){
    var rr=x.resposta||{};
    h+='<div class="small">'+esc('Resposta anterior, de '+(rr.quem||'-')+' em '+axData(rr.respondeuEm)+'.'+(x.anulado?' Anulada em '+axData(x.anulado.em)+(x.anulado.por?' por '+x.anulado.por:'')+': '+(x.anulado.motivo||''):''))+'</div>';
    h+=aceiteFotoLinhaHTML(rr);
  });
  return h+'</div></div>';
}
// guarda o pedido que o servidor devolveu, na hora, e manda o bloco de conexão sincronizar
function aceiteGuarda(id,pedido){
  if(!id||!pedido)return;
  S.aceitesCliente=aceiteLista().filter(function(d){return d.id!==id}).concat([Object.assign({},pedido,{id:id})]);
  aceiteRedesenha();
  if(window.KlNet)window.KlNet.agora();
}
// envio de uma rota de aprovação com o corpo (que leva a chave). Sem resposta, devolve status 0.
function aceiteEnvia(rota,corpo){
  return window.KlNet.api('POST',rota,corpo).then(function(r){return r},function(){return {status:0,json:null}});
}
// mensagem para quem está na tela: a do servidor quando há, senão a padrão
function aceiteMensagem(r,padrao){return r&&r.json&&r.json.mensagem?String(r.json.mensagem):padrao}

