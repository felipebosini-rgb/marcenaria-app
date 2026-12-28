/* ----- janela "Pedir aprovação" ----- */
function aceitePedir(pid){
  var p=projById(pid);if(!p||!S.canWrite||window.KL_CAMPO)return;
  if(!aceiteOnline()){toast(ACEITE_SEM_CONEXAO,true);return}
  var ax=axDoc(pid)||{},vers=aceiteVersoes(pid);
  // a janela guarda o que a pessoa viu quando abriu (ver aceiteVistos); o servidor confere isso, não o do clique
  AJ={pid:pid,passo:'montar',marcados:[],versao:vers.some(function(v){return v.id===ax.atual})?ax.atual:'',semDesenho:false,valor:false,obs:'',
    ver:aceiteVistos(pid),chave:null,sig:null,enviando:false,espera:false,t:null,erro:'',aviso:'',pendente:false,pessoas:[]};
  openModal('<div id="aceite-janela"></div>');
  aceiteJanelaDesenha();
  aceiteFocaPrimeiro('#aceite-janela');
}
// primeiro desenho de uma janela da aprovação: foco no título (Pedir) ou no primeiro campo (as outras), e a base do aviso de alteração pendente
function aceiteFocaPrimeiro(sel){
  var el=$(sel);if(!el)return;
  if(!(window.matchMedia&&matchMedia('(pointer:coarse)').matches)){
    if(sel==='#aceite-janela')aceiteFocaTitulo(); // a janela Pedir começa no título: as caixas de arquivo não são puladas
    else if(sel==='#aceite-envio')avFocaTitulo();
    else{var f=el.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=file]),textarea,select');if(f)f.focus({preventScroll:true})}
  }
  S.modalFoto=modalCampos();
}
// o título recebe o foco quando a etapa da janela muda (confirmar e voltar)
function aceiteFocaTitulo(){var t=$('#aceite-janela h2');if(t)t.focus()}
function aceiteAbertaJanela(J){return AJ===J&&!!$('#aceite-janela')}
function aceiteJanelaDesenha(){
  var J=AJ,el=$('#aceite-janela');if(!J||!el)return;
  aceiteRedesenhaCom(el,J.passo==='confirmar'?aceiteConfirmaHTML(J):aceiteMontarHTML(J));
  J.sigDes=aceiteJanelaSig(J);
}
// o que a janela Pedir mostra do projeto, do último pedido, das versões e da conexão (não o que a pessoa digitou): só essa mudança redesenha (ver aceiteJanelaRele)
function aceiteJanelaSig(J){
  var p=projById(J.pid)||{},u=aceiteUltimo(aceiteDoProjeto(J.pid)),ax=axDoc(J.pid)||{},
      cli=(S.clientes||[]).filter(function(c){return c.id===p.clienteId})[0]||{};
  return JSON.stringify([p.nome,p.clienteId,nomeCliente(p.clienteId),cli.telefone||'',p.valor,aceiteValorOk(p),
    aceiteElegiveis(p).map(function(a){return [a.id,a.nome,a.tipo,a.enviadoEm]}),
    aceiteVersoes(J.pid).map(function(v){return [v.id,v.enviadoEm,v.por,v.paralela===true]}),
    ax.atual||'',u?[u.id,u.estado,u.n]:null,aceiteOnline(),aceiteTravado(J),aceiteEnvioPendente(J),J.passo,!!J.enviando,J.aviso||'',J.erro||'']);
}
// passa para a tela o que está marcado agora (só quando a tela mostra a etapa de montar)
function aceiteJanelaLe(J){
  var el=$('#aceite-janela');if(!J||!el||!el.querySelector('[data-passo=montar]'))return;
  J.marcados=Array.prototype.map.call(el.querySelectorAll('input[name=aceite-arq]:checked'),function(i){return i.value});
  var r=el.querySelector('input[name=aceite-ver]:checked');if(r)J.versao=r.value;
  var sd=el.querySelector('#aceite-sem-desenho');if(sd)J.semDesenho=sd.checked;
  var va=el.querySelector('#aceite-valor');if(va)J.valor=va.checked&&!va.disabled;
  var ob=el.querySelector('#aceite-obs');if(ob)J.obs=ob.value;
  if(aceiteVersoes(J.pid).length)J.semDesenho=false;
  if(Array.isArray(J.pessoas))J.pessoas=J.pessoas.map(function(q,i){
    q=q||{};var n=el.querySelector('#aceite-pes-nome-'+i),v=el.querySelector('#aceite-pes-vinc-'+i),t=el.querySelector('#aceite-pes-tel-'+i);
    return {nome:n?n.value:(q.nome||''),vinculo:v?v.value:(q.vinculo||''),telefone:t?t.value:(q.telefone||'')};
  });
}
// motivo para não fechar ainda (ou '' se pode)
function aceiteErroMontar(J){
  var vers=aceiteVersoes(J.pid);
  if(!J.marcados.length)return 'Marque pelo menos um arquivo para o cliente.';
  if(vers.some(function(v){return v.paralela===true}))return 'Escolha antes qual versão vale.';
  if(!vers.length){if(!J.semDesenho)return 'Marque a caixa para fechar sem desenho, ou envie o projeto do Axiordos antes.'}
  else if(!J.versao)return 'Escolha a versão do desenho.';
  return aceiteErroPessoas(J);
}
// aviso por arquivo marcado mais antigo que a versão escolhida (só alerta; o anexo só tem o dia)
function aceiteAlertas(J,p,vers){
  if(!vers.length||J.semDesenho||!J.versao)return '';
  var v=vers.filter(function(x){return x.id===J.versao})[0];if(!v)return '';
  var dia=aceiteDiaISO(v.enviadoEm);if(!dia)return '';
  return aceiteElegiveis(p).filter(function(a){return J.marcados.indexOf(a.id)>=0&&a.enviadoEm&&a.enviadoEm<dia}).map(function(a){
    var msg=a.tipo==='pdf'?'Este arquivo é mais antigo que o desenho. Confira se é da versão certa.':'Esta imagem é mais antiga que o desenho. Confira se é da versão certa.';
    return '<div class="banner warn"><b>'+esc(a.nome)+'</b>: '+esc(msg)+'</div>';
  }).join('');
}
function aceiteErroHTML(J){
  var h='';
  if(J.aviso)h+='<div class="banner warn">'+esc(J.aviso)+'</div>';
  if(J.erro)h+='<div class="banner warn" role="alert">'+esc(J.erro)+'</div>';
  if(!aceiteOnline())h+='<p class="small">'+esc(ACEITE_SEM_CONEXAO)+'</p>';
  else if(J.passo==='montar'){var m=aceiteErroMontar(J);if(m)h+='<p class="small muted">'+esc(m)+'</p>'}
  return h;
}
// botão Fechar sozinho, para a janela que não tem o que fazer
function aceiteFecharHTML(){return '<div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Fechar</button></div>'}
// envio sem resposta pendente: o servidor pode já ter cancelado o pedido aberto, então o aviso de cancelamento sai (J.pendente, não J.erro: Voltar apaga o erro e o aviso não pode voltar)
function aceiteEnvioPendente(J){return !!J.sig&&!!J.pendente}
function aceitePara(p){
  var cli=(S.clientes||[]).filter(function(c){return c.id===p.clienteId})[0]||{};
  return esc(nomeCliente(p.clienteId))+(cli.telefone?' · '+esc(cli.telefone):' <span class="small">O cliente está sem telefone no cadastro.</span>');
}
function aceiteMontarHTML(J){
  var p=projById(J.pid);if(!p)return '<p>Este projeto não existe mais.</p>'+aceiteFecharHTML();
  var elig=aceiteElegiveis(p),vers=aceiteVersoes(J.pid),ax=axDoc(J.pid)||{},u=aceiteUltimo(aceiteDoProjeto(J.pid)),vOk=aceiteValorOk(p);
  var h='<h2 id="aceite-titulo" tabindex="-1">Pedir aprovação</h2><p class="lead">'+esc(p.nome)+' · '+esc(nomeCliente(p.clienteId))+'</p><div data-passo="montar">';
  if(!elig.length)return h+'<p>Anexe antes as imagens ou o PDF que o cliente vai ver.</p>'+aceiteFecharHTML()+'</div>';
  h+='<h3>Arquivos para o cliente</h3>'+elig.map(function(a){
    return '<label class="pl aceite-pl"><input type="checkbox" name="aceite-arq" value="'+esc(a.id)+'"'+(J.marcados.indexOf(a.id)>=0?' checked':'')+(J.marcados.indexOf(a.id)<0&&J.marcados.length>=10?' disabled':'')+'><span class="pl-t"><b>'+esc(a.nome)+'</b><span class="small muted">'+esc(fmtDate(a.enviadoEm))+'</span></span></label>';
  }).join('')+'<p class="small"><span id="aceite-contador">'+J.marcados.length+' de 10</span></p>';
  h+='<h3>Versão do desenho</h3>';
  if(vers.length){
    h+=vers.slice().reverse().map(function(v){
      var rot=v.id===ax.atual?'Versão atual':(v.paralela===true?'Versão em paralelo':'Versão guardada');
      return '<label class="pl aceite-pl"><input type="radio" name="aceite-ver" value="'+esc(v.id)+'"'+(J.versao===v.id?' checked':'')+'><span class="pl-t"><b>'+rot+'</b><span class="small muted">'+esc('Enviada em '+axData(v.enviadoEm)+(v.por?' por '+v.por:''))+'</span></span></label>';
    }).join('');
  }else{
    h+='<label class="pl aceite-pl"><input type="checkbox" id="aceite-sem-desenho"'+(J.semDesenho?' checked':'')+'><span class="pl-t">Fechar sem desenho. O sistema não vai avisar se o desenho mudar.</span></label>';
  }
  h+='<div id="aceite-alertas">'+aceiteAlertas(J,p,vers)+'</div>';
  h+='<div id="aceite-medicao">'+aceiteMedicaoHTML(p)+'</div>';
  h+='<h3>Valor</h3><label class="pl aceite-pl"><input type="checkbox" id="aceite-valor"'+(vOk&&J.valor?' checked':'')+(vOk?'':' disabled')+'><span class="pl-t">Mostrar o valor ao cliente'+(vOk?' ('+esc(money(p.valor))+')':'')+'</span></label>'+(vOk?'':'<p class="small muted">O projeto não tem valor maior que zero.</p>');
  h+='<h3>Para</h3><p>'+aceitePara(p)+'</p>';
  h+=fld('aceite-obs','Observação para o cliente (opcional)','<textarea id="aceite-obs" maxlength="300" rows="3">'+esc(J.obs)+'</textarea>');
  h+=aceitePessoasHTML(J);
  if(u&&u.estado==='aberto'&&!aceiteEnvioPendente(J))h+='<p class="small">'+esc('O pedido nº '+u.n+', que está aberto, será cancelado.')+'</p>';
  h+='<div id="aceite-erro">'+aceiteErroHTML(J)+'</div>';
  h+='<div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Fechar</button><button type="button" class="btn primary" id="aceite-fechar" data-action="aceite-fechar"'+(aceiteErroMontar(J)||!aceiteOnline()||aceiteTravado(J)?' disabled':'')+'>'+(aceiteTravado(J)?'Atualizando…':'Fechar o pedido')+'</button></div>';
  return h+'</div>';
}
// "Quem mais pode responder": até 3 pessoas além do cliente. Os nomes e vínculos ficam em J.pessoas; o servidor confere o resto
function aceitePessoasHTML(J){
  var L=Array.isArray(J.pessoas)?J.pessoas:[],h='<h3>Quem mais pode responder (opcional)</h3>';
  L.forEach(function(q,i){
    q=q||{};
    h+='<div class="aceite-pessoa">'+
      fld('aceite-pes-nome-'+i,'Nome','<input id="aceite-pes-nome-'+i+'" type="text" maxlength="80" value="'+esc(q.nome||'')+'">')+
      fld('aceite-pes-vinc-'+i,'Vínculo','<select id="aceite-pes-vinc-'+i+'">'+opt('','Escolha…',!q.vinculo)+Object.keys(ACEITE_VINC_PESSOA).map(function(k){return opt(k,ACEITE_VINC_PESSOA[k],q.vinculo===k)}).join('')+'</select>')+
      fld('aceite-pes-tel-'+i,'Telefone (opcional)','<input id="aceite-pes-tel-'+i+'" type="tel" inputmode="tel" maxlength="40" value="'+esc(q.telefone||'')+'">')+
      '<div class="actions"><button type="button" class="btn sm" data-action="aceite-pessoa-tira" data-i="'+i+'" aria-label="Tirar a pessoa '+(i+1)+'">Tirar</button></div></div>';
  });
  if(L.length<ACEITE_PESSOAS_MAX)h+='<div class="actions"><button type="button" class="btn sm" id="aceite-pessoa-incluir" data-action="aceite-pessoa-inclui">Incluir pessoa</button></div>';
  return h;
}
function aceitePessoaInclui(){
  var J=AJ;if(!J||J.passo!=='montar'||J.enviando)return;
  aceiteJanelaLe(J);
  if(J.pessoas.length>=ACEITE_PESSOAS_MAX)return;
  J.pessoas.push({nome:'',vinculo:'',telefone:''});
  aceiteJanelaDesenha();
  var n=$('#aceite-pes-nome-'+(J.pessoas.length-1));if(n)n.focus();
}
function aceitePessoaTira(i){
  var J=AJ;if(!J||J.passo!=='montar'||J.enviando)return;
  aceiteJanelaLe(J);
  if(!J.pessoas[i])return;
  J.pessoas.splice(i,1);
  aceiteJanelaDesenha();
  var b=$('#aceite-pessoa-incluir');if(b)b.focus();
}
// a linha sem nome ou sem vínculo impede o fechamento, com a frase que diz o que falta
function aceiteErroPessoas(J){
  var L=Array.isArray(J.pessoas)?J.pessoas:[];
  for(var i=0;i<L.length;i++){
    if(!String(L[i].nome||'').trim())return 'Escreva o nome de cada pessoa do pedido, ou tire a linha.';
    if(!L[i].vinculo)return 'Escolha o vínculo de cada pessoa do pedido.';
  }
  return '';
}
// as pessoas que vão no pedido (sem o cliente), com o que foi digitado; o telefone vai só se foi escrito
function aceitePessoasCorpo(J){
  return (Array.isArray(J.pessoas)?J.pessoas:[]).map(function(q){
    var o={nome:String(q.nome||'').trim(),vinculo:q.vinculo||''},t=String(q.telefone||'').trim();
    if(t)o.telefone=t;
    return o;
  });
}
// pessoas do pedido além do cliente, em uma linha já escapada ('' se não há)
// tel: como mostrar o telefone (o histórico passa fmtTel; a confirmação mostra o que foi digitado)
function aceitePessoasFrase(L,tel){
  return (Array.isArray(L)?L:[]).filter(function(q){return q&&q.vinculo!=='cliente'&&String(q.nome||'').trim()}).map(function(q){
    var fone=q.telefone?(tel?tel(q.telefone):String(q.telefone)):'';
    return esc(String(q.nome))+' ('+esc(ACEITE_VINC_PESSOA[q.vinculo]||ACEITE_VINCULO[q.vinculo]||String(q.vinculo||'-'))+(fone?', '+esc(fone):'')+')';
  }).join(' · ');
}
// linha "Também podem responder" da confirmação
function aceitePessoasTxt(J){var f=aceitePessoasFrase(J.pessoas);return f?'<p class="small">'+esc('Também podem responder: ')+f+'</p>':''}
// a etapa de confirmação, na mesma janela
function aceiteConfirmaHTML(J){
  var p=projById(J.pid)||{},elig=aceiteElegiveis(p),vers=aceiteVersoes(J.pid),u=aceiteUltimo(aceiteDoProjeto(J.pid)),
      v=vers.filter(function(x){return x.id===J.versao})[0];
  var h='<h2 id="aceite-titulo" tabindex="-1">Fechar o pedido</h2><div data-passo="confirmar">';
  h+='<p>Depois de fechado, o pedido não muda. Os arquivos ficam guardados e não podem ser apagados. Para trocar um arquivo, feche outro pedido.</p>';
  h+='<p>Depois de fechar, use Enviar ao cliente para mandar a mensagem e os arquivos.</p>';
  h+='<h3>Arquivos</h3>'+elig.filter(function(a){return J.marcados.indexOf(a.id)>=0}).map(function(a){return '<div class="small">'+esc(a.nome)+'</div>'}).join('');
  h+='<h3>Desenho</h3><p class="small">'+(J.semDesenho||!v?'Sem desenho: o sistema não vai avisar se o desenho mudar.':esc('Versão enviada em '+axData(v.enviadoEm)+(v.por?' por '+v.por:'')))+'</p>';
  h+='<h3>Valor</h3><p class="small">'+(J.valor?esc('Será mostrado: '+money(p.valor)):'Não será mostrado')+'</p>';
  h+='<h3>Para</h3><p class="small">'+aceitePara(p)+'</p>'+aceitePessoasTxt(J);
  if(J.obs)h+='<p class="small">'+esc('Observação: '+J.obs)+'</p>';
  if(u&&u.estado==='aberto'&&!aceiteEnvioPendente(J))h+='<p class="small">'+esc('O pedido nº '+u.n+', que está aberto, será cancelado.')+'</p>';
  h+='<div id="aceite-medicao">'+aceiteMedicaoHTML(p)+'</div>';
  h+='<div id="aceite-erro">'+aceiteErroHTML(J)+'</div>';
  h+='<div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="aceite-voltar"'+(J.enviando?' disabled':'')+'>Voltar</button><button type="button" class="btn primary" id="aceite-confirmar" data-action="aceite-confirmar"'+(J.enviando||!aceiteOnline()?' disabled':'')+'>'+(J.enviando?'Enviando…':'Confirmar')+'</button></div>';
  return h+'</div>';
}
// atualiza só o que muda com a marcação (o foco e o texto digitado ficam)
function aceiteJanelaParcial(){
  var J=AJ,el=$('#aceite-janela');if(!J||!el||J.passo!=='montar')return;
  var p=projById(J.pid);if(!p)return;
  var c=$('#aceite-contador');if(c)c.textContent=J.marcados.length+' de 10';
  var al=$('#aceite-alertas');if(al)al.innerHTML=aceiteAlertas(J,p,aceiteVersoes(J.pid));
  var er=$('#aceite-erro');if(er)er.innerHTML=aceiteErroHTML(J);
  var bt=$('#aceite-fechar');if(bt){bt.disabled=!!aceiteErroMontar(J)||!aceiteOnline()||aceiteTravado(J);bt.textContent=aceiteTravado(J)?'Atualizando…':'Fechar o pedido'}
  Array.prototype.forEach.call(el.querySelectorAll('input[name=aceite-arq]'),function(i){i.disabled=!i.checked&&J.marcados.length>=10});
}
function aceiteIrConfirmar(){
  var J=AJ;if(!J||J.passo!=='montar'||J.enviando)return;
  aceiteJanelaLe(J);
  if(aceiteErroMontar(J)||!aceiteOnline()){aceiteJanelaDesenha();return}
  // a chave nasce no envio (aceiteChaveEnvio): troca quando o corpo muda, e em 400, 409 e 422
  clearTimeout(J.t);J.espera=false; // a pessoa seguiu adiante: a espera do 409 acaba
  J.passo='confirmar';J.erro='';J.aviso='';
  aceiteJanelaDesenha();aceiteFocaTitulo();
}
function aceiteVoltar(){var J=AJ;if(!J||J.enviando)return;J.passo='montar';J.erro='';aceiteJanelaDesenha();aceiteFocaTitulo()}
function aceiteConfirma(){
  var J=AJ;if(!J||J.passo!=='confirmar'||J.enviando)return;
  if(!aceiteOnline()){J.erro=ACEITE_SEM_CONEXAO;aceiteJanelaDesenha();return}
  if(aceiteVersoes(J.pid).length)J.semDesenho=false;
  var corpo={projetoId:J.pid,arquivos:J.marcados.slice(),mostraValor:!!J.valor,pessoas:aceitePessoasCorpo(J),observacao:J.obs,
    ultimoVisto:J.ver.ultimoVisto,atualVista:J.ver.atualVista,valorVisto:J.ver.valorVisto};
  if(J.semDesenho)corpo.semDesenho=true;else corpo.versao=J.versao;
  corpo.chave=aceiteChaveEnvio(J,corpo);
  J.enviando=true;J.erro='';aceiteJanelaDesenha();
  aceiteEnvia('/api/aceite/fechar',corpo).then(function(r){aceiteRespostaFechar(J,r)});
}
// 200 guarda e volta à lista de arquivos; 409 relê o que a pessoa viu (sem perder o marcado); 400 e 422 pedem correção; 5xx ou sem resposta mantém a chave e marca J.pendente
function aceiteRespostaFechar(J,r){
  var eraConfirma=J.passo==='confirmar';
  J.enviando=false;
  var st=r.status,j=r.json||{};
  if(st===0||st>=500)J.pendente=true; // sem resposta: o servidor pode ter gravado (ver aceiteEnvioPendente)
  else if(st===200||st===400||st===409||st===422)J.pendente=false; // resposta que diz o que aconteceu: limpa; outros códigos mantêm o valor
  if(st===200&&j.pedido){
    var aberta=aceiteAbertaJanela(J);
    aceiteGuarda(j.id,j.pedido);
    if(AJ===J)AJ=null;
    if(aberta){closeModal();modalArquivos(J.pid)}
    toast('Pedido nº '+j.pedido.n+' fechado. Agora envie ao cliente.');
    return;
  }
  if(st===0||st>=500)J.erro=aceiteAbertaJanela(J)?ACEITE_SEM_RESPOSTA:ACEITE_SEM_CONFIRMA;
  else if(st===409){
    J.chave=window.KlNet.novaChave();J.sig=null;J.passo='montar';J.erro=aceiteMensagem(r,'O pedido mudou enquanto você olhava. Confira e feche de novo.');
    // só relê e espera se esta janela ainda é a aberta; se não, a mensagem vai no toast
    if(aceiteAbertaJanela(J)){J.enviado=J.ver;aceiteRelerVistos(J);aceiteEspera(J)}
    window.KlNet.agora();
  }
  else if(st===400||st===422){J.chave=window.KlNet.novaChave();J.sig=null;J.passo='montar';J.erro=aceiteMensagem(r,'Não foi possível fechar o pedido. Confira e tente de novo.')}
  else{J.erro=aceiteMensagem(r,'Não foi possível fechar o pedido. Confira e tente de novo.')}
  if(aceiteAbertaJanela(J)){aceiteJanelaDesenha();if(eraConfirma&&J.passo==='montar')aceiteFocaTitulo()}
  else toast(J.erro,true);
}
// relê o que a pessoa viu agora (o último pedido, a versão atual e o valor) e tira da lista o que não existe mais
function aceiteRelerVistos(J){
  aceiteJanelaLe(J);
  if(projById(J.pid))J.ver=aceiteVistos(J.pid);
  aceitePoda(J);
  aceiteJanelaDesenha();
}
// confere o que a pessoa escolheu com o dado atual e tira o que não existe mais (arquivo marcado e versão); devolve true se tirou algo escolhido
function aceitePoda(J){
  var p=projById(J.pid);if(!p)return false;
  var ids=aceiteElegiveis(p).map(function(a){return a.id}),vers=aceiteVersoes(J.pid),ax=axDoc(J.pid)||{},av=[],antes=J.marcados.length,tirou=false;
  J.marcados=J.marcados.filter(function(i){return ids.indexOf(i)>=0});
  if(J.marcados.length<antes){av.push('Um arquivo marcado não está mais neste projeto e saiu da lista.');tirou=true}
  var sumiu=!!J.versao&&!vers.some(function(v){return v.id===J.versao});
  if(sumiu)J.versao='';
  if(!J.versao&&vers.length)J.versao=vers.some(function(v){return v.id===ax.atual})?ax.atual:'';
  if(sumiu){av.push(!vers.length?'A versão escolhida não está mais guardada.':J.versao?'A versão escolhida não está mais guardada. Marquei a versão atual. Confira.':'A versão escolhida não está mais guardada. Escolha outra.');tirou=true}
  if(vers.length)J.semDesenho=false;
  if(J.valor&&!aceiteValorOk(p)){J.valor=false;av.push('O projeto está sem valor. O valor não será mostrado. Confira.');tirou=true}
  if(av.length)J.aviso=av.join(' '); // só troca o aviso quando há um novo: reler de novo não apaga o que já foi dito
  return tirou;
}
// 409: a janela espera o dado novo por ACEITE_ESPERA_MS; cada aviso de dado relê o que a pessoa viu (aceiteDadoNovo)
function aceiteEspera(J){
  clearTimeout(J.t);J.espera=true;
  J.t=setTimeout(function(){
    if(!J.espera)return;
    J.espera=false;
    aceiteReleEspera(J);
  },ACEITE_ESPERA_MS);
}
// relê o que a pessoa viu, se a janela de J ainda está na tela
function aceiteReleEspera(J){
  if(J===AJ){if(aceiteAbertaJanela(J))aceiteRelerVistos(J)}
  else if(aceiteFormAberta(J))aceiteRelerV(J);
}
// aviso de dado (sub): com a espera ligada, relê depois do aviso (setTimeout 0), porque os dados chegam em avisos separados
function aceiteDadoNovo(){
  [AJ,AR,AM].forEach(function(J){
    if(!J||!J.espera)return;
    setTimeout(function(){if(J.espera)aceiteReleEspera(J)},0);
  });
}
// o botão de enviar fica desligado enquanto a espera não trouxe nada novo em relação ao que foi mandado
function aceiteTravado(J){
  if(!J||!J.espera||J.enviado==null)return false;
  return J===AJ?JSON.stringify(J.ver)===JSON.stringify(J.enviado):J.v===J.enviado;
}
// o que a janela de resposta ou de motivo mostra do pedido, do aviso de estado e da conexão: só essa mudança redesenha (um pedido mais novo muda o aviso)
function aceiteFormSig(J){var d=aceiteAtual(J.id);return (d?d.estado+'|'+d.v:'-')+'|'+aceiteOnline()+'|'+aceiteAcaoAviso(J===AR?'responder':J.acao,d)}
// rótulo do botão das janelas de resposta e de motivo (envio e espera vêm antes do texto normal)
function aceiteRotuloForm(J,normal){return J.enviando?(J.subindo?'Enviando a foto…':J===AR?'Registrando…':'Enviando…'):aceiteTravado(J)?'Atualizando…':normal}
// há pedido montado (etapa de confirmar) ou envio em curso: é o que klAlteracaoPendente precisa saber
function aceitePedidoMontado(){
  return !!((AJ&&aceiteAbertaJanela(AJ)&&(AJ.passo==='confirmar'||AJ.enviando))||(AR&&aceiteFormAberta(AR)&&AR.enviando)||(AM&&aceiteFormAberta(AM)&&AM.enviando)||(AV&&$('#aceite-envio')&&(AV.enviando||AV.sig)));
}
// chamada a cada mudança de dado com a janela aberta: se a janela ficou fechada, para de vigiar
function aceiteJanelaRele(){
  var J=AJ;if(!J)return;
  if(!$('#aceite-janela')){AJ=null;return}
  if(J.enviando)return; // com envio em curso, a resposta do envio é que redesenha a janela
  // na espera quem relê o que a pessoa viu é aceiteDadoNovo (depois de cada aviso de dado); aqui a poda corrige a lista e redesenha, para a conexão
  aceiteJanelaLe(J);
  var tirou=aceitePoda(J),volta=tirou&&J.passo==='confirmar'; // na confirmação, tirar algo escolhido volta a montar: a pessoa confere de novo
  if(volta)J.passo='montar';
  // só redesenha quando o que a janela mostra mudou: um seletor aberto (vínculo) não pode fechar por um dado que não muda nada aqui
  if(!tirou&&aceiteJanelaSig(J)===J.sigDes)return;
  aceiteJanelaDesenha();
  if(volta)aceiteFocaTitulo();
}
