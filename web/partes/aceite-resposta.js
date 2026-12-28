/* ----- janela "Registrar resposta" e janela de motivo, cancelar e anular (contrato 1b-iii; rotas /api/aceite/resposta, cancelar, anular) ----- */
var AR=null; // janela "Registrar resposta" aberta, ou null
var AM=null; // janela de motivo (cancelar ou anular) aberta, ou null
function aceiteAtual(id){return aceiteLista().filter(function(d){return d&&d.id===id})[0]||null}
// '' se a ação ainda vale para o pedido; senão, a situação atual (a janela mostra e o botão fica desligado)
function aceiteAcaoAviso(acao,d){
  if(!d)return 'Este pedido não existe mais.';
  var u=aceiteUltimo(aceiteDoProjeto(d.projetoId));
  if(acao==='responder'&&(d.estado==='aberto'||(d.estado==='anulado'&&u&&u.id===d.id)))return '';
  if(acao==='cancelar'&&d.estado==='aberto')return '';
  if(acao==='anular'&&(d.estado==='aprovado'||d.estado==='mudanca'))return '';
  return aceiteEstadoFrase(d,u)+' Feche esta janela.';
}
// o que o pedido virou, em uma frase (aviso da janela e do toast)
function aceiteEstadoFrase(d,u){
  if(d.estado==='aprovado')return 'Este pedido já tem resposta: o cliente aprovou.';
  if(d.estado==='mudanca')return 'Este pedido já tem resposta: o cliente pediu mudança.';
  if(d.estado==='cancelado')return 'Este pedido foi cancelado.';
  if(d.estado==='anulado')return u&&u.id===d.id?'A resposta deste pedido foi anulada.':'A resposta deste pedido foi anulada e já existe um pedido mais novo.';
  return 'Este pedido ainda não tem resposta.';
}
// '' se a janela pode abrir; senão, o motivo (vai em toast)
function aceiteAbreChecagem(acao,id){
  if(!S.canWrite||window.KL_CAMPO)return 'Só quem pode escrever neste projeto registra isto.';
  if(!aceiteOnline())return ACEITE_SEM_CONEXAO;
  if(acao==='anular'&&naNuvem()&&S.admin!==true)return 'Só um administrador anula uma resposta.';
  return aceiteAcaoAviso(acao,aceiteAtual(id));
}
// aviso que a confirmação de exclusão acrescenta quando o projeto (ou um projeto do cliente) tem aprovação registrada
function aceiteAvisoExclusao(kind,id){
  var pids=kind==='projeto'?[id]:kind==='cliente'?S.projetos.filter(function(p){return p.clienteId===id}).map(function(p){return p.id}):[];
  if(!pids.some(function(pid){return aceiteDoProjeto(pid).length>0}))return '';
  return kind==='cliente'?'Um projeto deste cliente tem aprovação registrada. Excluir apaga o registro.':'Este projeto tem aprovação do cliente registrada. Excluir apaga o registro.';
}
// redesenha uma janela sem tirar o foco nem a posição do cursor do campo que a pessoa está usando
function aceiteRedesenhaCom(el,html){
  var a=document.activeElement,f=null;
  if(a&&el.contains(a)&&(a.id||a.name)){
    f={id:a.id,name:a.name,value:a.value,tipo:a.type,sel:null};
    try{f.sel=[a.selectionStart,a.selectionEnd]}catch(e){}
  }
  el.innerHTML=html;
  if(!f)return;
  var n=null;
  if(f.id)n=document.getElementById(f.id);
  else Array.prototype.some.call(el.querySelectorAll('input,select,textarea'),function(i){if(i.name===f.name&&i.value===f.value&&i.type===f.tipo){n=i;return true}return false});
  if(!n||!el.contains(n))return;
  n.focus({preventScroll:true});
  if(f.sel&&f.sel[0]!=null&&n.setSelectionRange){try{n.setSelectionRange(f.sel[0],f.sel[1])}catch(e){}}
}
function aceiteAgoraLocal(){var d=new Date();return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes())}
function aceiteNomeProjeto(pid){var p=projById(pid)||{};return esc(p.nome||'')+' · '+esc(nomeCliente(p.clienteId))}
// com aviso de estado (av), a frase de "sem resposta" não aparece: o aviso diz o que o pedido virou
function aceiteErroBanner(J,av){var e=J.erro&&!(av&&J.erro===ACEITE_SEM_RESPOSTA_GRAVA)?J.erro:'';return (e?'<div class="banner warn" role="alert">'+esc(e)+'</div>':'')+(aceiteOnline()?'':'<p class="small">'+esc(ACEITE_SEM_CONEXAO)+'</p>')}
function aceiteFaltaHTML(f){return f?'<p class="small muted">'+esc(f)+'</p>':''}
// a chave vale para o mesmo corpo; se a pessoa mudou algo depois de uma falha sem resposta, a chave nova impede devolver a resposta antiga
function aceiteChaveEnvio(J,corpo){
  var s=JSON.stringify(corpo);
  if(!J.chave||(J.sig&&J.sig!==s))J.chave=window.KlNet.novaChave();
  J.sig=s;
  return J.chave;
}

/* ----- Registrar resposta ----- */
function aceiteResponder(id){
  var m=aceiteAbreChecagem('responder',id);if(m){toast(m,true);return}
  var d=aceiteAtual(id);
  AM=null;
  AR={id:id,pid:d.projetoId,n:d.n,v:Number(d.v)||0,chave:window.KlNet.novaChave(),sig:null,tipo:'',pessoa:'',quem:'',vinculo:'',telefone:'',canal:'',quando:aceiteAgoraLocal(),texto:'',audio:false,c1:false,c2:false,foto:null,fotoId:'',semFoto:'',subindo:false,enviando:false,erro:'',espera:false,t:null};
  openModal('<div id="aceite-resposta"></div>');
  aceiteRespostaDesenha();
  aceiteFocaPrimeiro('#aceite-resposta');
}
function aceiteRespostaLe(J){
  var el=$('#aceite-resposta');if(!el||!el.querySelector('[data-passo=resposta]'))return;
  var r=el.querySelector('input[name=ar-tipo]:checked');J.tipo=r?r.value:'';
  r=el.querySelector('input[name=ar-pessoa]:checked');J.pessoa=r?r.value:'';
  var c;
  if((c=$('#ar-quem')))J.quem=c.value;
  if((c=$('#ar-vinc')))J.vinculo=c.value;
  if((c=$('#ar-tel')))J.telefone=c.value;
  if((c=$('#ar-canal')))J.canal=c.value;
  if((c=$('#ar-quando')))J.quando=c.value;
  if((c=$('#ar-texto')))J.texto=c.value;
  if((c=$('#ar-audio')))J.audio=c.checked;
  if((c=$('#ar-c1')))J.c1=c.checked;
  if((c=$('#ar-c2')))J.c2=c.checked;
  if((c=$('#ar-semfoto')))J.semFoto=c.value;
}
// primeiro problema do formulário, na ordem da tela ('' se pode enviar)
function aceiteRespostaFalta(J){
  if(!J.tipo)return 'Marque se o cliente aprovou ou pediu mudança.';
  if(!J.pessoa)return 'Escolha quem respondeu.';
  if(J.pessoa==='outra'){
    if(!J.quem.trim())return 'Escreva quem respondeu.';
    if(!J.vinculo)return 'Escolha o vínculo de quem respondeu.';
  }
  if(!J.canal)return 'Escolha por onde o cliente respondeu.';
  if(!J.quando||isNaN(new Date(J.quando).getTime()))return 'Informe o dia e a hora da resposta.';
  if((J.canal==='whatsapp'||J.canal==='email'||J.audio)&&!J.texto.trim())return J.audio?'Escreva o que o cliente disse no áudio.':'Escreva o que o cliente respondeu.';
  if(J.canal==='whatsapp'&&!J.foto&&!String(J.semFoto||'').trim())return 'Anexe a foto da conversa ou escreva por que não tem.';
  // o motivo só vai ao servidor quando não há foto; conta as letras como o servidor (espaços juntos contam uma vez)
  if(!J.foto&&Array.from(String(J.semFoto||'').replace(/\s+/g,' ').trim()).length>200)return 'O motivo de não ter comprovante leva até 200 letras.';
  if(!J.c1||!J.c2)return 'Marque as duas confirmações antes de registrar.';
  return '';
}
// até 3 palavras e até 15 letras (mesma contagem do servidor): só avisa, não impede
function aceiteRespostaCurta(J){
  var t=J.texto.trim();if(!t)return false;
  return t.split(/\s+/).length<=3&&Array.from(t).length<=15;
}
function aceiteRespostaAvisoHTML(J){
  return aceiteRespostaCurta(J)?'<div class="banner warn">'+esc('Resposta curta. Confirme que ela responde direto à mensagem do pedido nº '+J.n+'.')+'</div>':'';
}
function aceiteRespostaDesenha(){
  var el=$('#aceite-resposta');if(!el||!AR)return;
  var J=AR,d=aceiteAtual(J.id),on=aceiteOnline(),av=aceiteAcaoAviso('responder',d),
      pessoas=(d&&Array.isArray(d.pessoas))?d.pessoas:[],h='';
  h+='<h2 id="ar-titulo">'+(d&&d.estado==='anulado'?'Registrar a resposta certa':'Registrar resposta')+'</h2>';
  h+='<p class="lead">'+aceiteNomeProjeto(J.pid)+' · pedido nº '+J.n+'</p><div data-passo="resposta">';
  if(av)h+='<div class="banner warn" role="alert">'+esc(av)+'</div>';
  h+='<h3>O que o cliente respondeu</h3>';
  h+='<label class="pl aceite-pl"><input type="radio" name="ar-tipo" value="aprovado"'+(J.tipo==='aprovado'?' checked':'')+'><span class="pl-t"><b>Aprovou</b></span></label>';
  h+='<label class="pl aceite-pl"><input type="radio" name="ar-tipo" value="mudanca"'+(J.tipo==='mudanca'?' checked':'')+'><span class="pl-t"><b>Pediu mudança</b></span></label>';
  h+='<h3>Quem respondeu</h3>';
  h+=pessoas.map(function(q,i){q=q||{};return '<label class="pl aceite-pl"><input type="radio" name="ar-pessoa" value="'+i+'"'+(J.pessoa===String(i)?' checked':'')+'><span class="pl-t"><b>'+esc(q.nome||'')+'</b><span class="small muted">'+esc(ACEITE_VINCULO[q.vinculo]||q.vinculo||'')+'</span></span></label>'}).join('');
  h+='<label class="pl aceite-pl"><input type="radio" name="ar-pessoa" value="outra"'+(J.pessoa==='outra'?' checked':'')+'><span class="pl-t"><b>Outra pessoa</b></span></label>';
  if(J.pessoa==='outra'){
    h+=fld('ar-quem','Nome de quem respondeu','<input id="ar-quem" type="text" maxlength="80" value="'+esc(J.quem)+'">','Fica marcado como fora da lista do pedido.');
    h+=fld('ar-vinc','Vínculo','<select id="ar-vinc">'+opt('','Escolha…',!J.vinculo)+Object.keys(ACEITE_VINCULO).map(function(k){return opt(k,ACEITE_VINCULO[k],J.vinculo===k)}).join('')+'</select>');
    h+=fld('ar-tel','Telefone (opcional)','<input id="ar-tel" type="tel" inputmode="tel" value="'+esc(J.telefone)+'">');
  }
  h+=fld('ar-canal','Por onde','<select id="ar-canal">'+opt('','Escolha…',!J.canal)+Object.keys(ACEITE_CANAL).map(function(k){return opt(k,ACEITE_CANAL[k],J.canal===k)}).join('')+'</select>');
  h+=fld('ar-quando','Dia e hora da resposta','<input id="ar-quando" type="datetime-local" value="'+esc(J.quando)+'">');
  h+=fld('ar-texto',J.audio?'O que o cliente disse':'O texto do cliente','<textarea id="ar-texto" maxlength="1000" rows="3">'+esc(J.texto)+'</textarea><div id="ar-aviso">'+aceiteRespostaAvisoHTML(J)+'</div>');
  h+='<label class="chk"><input type="checkbox" id="ar-audio"'+(J.audio?' checked':'')+'> A resposta foi em áudio</label>';
  h+=aceiteFotoHTML(J);
  h+='<h3>Antes de registrar</h3>';
  h+='<label class="pl aceite-pl"><input type="checkbox" id="ar-c1"'+(J.c1?' checked':'')+'><span class="pl-t">A resposta veio depois do envio deste pedido</span></label>';
  h+='<label class="pl aceite-pl"><input type="checkbox" id="ar-c2"'+(J.c2?' checked':'')+'><span class="pl-t">'+esc('A resposta cita o pedido nº '+J.n+' ou responde direto à mensagem dele')+'</span></label>';
  h+='<div id="ar-erro">'+aceiteErroBanner(J,av)+'</div>';
  h+='<div id="ar-falta">'+aceiteFaltaHTML(aceiteRespostaFalta(J))+'</div>';
  h+='<div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Fechar</button><button type="button" class="btn primary" id="ar-enviar" data-action="aceite-resp-enviar"'+((J.enviando||!on||av||aceiteTravado(J))?' disabled':'')+'>'+aceiteRotuloForm(J,'Registrar')+'</button></div>';
  h+='</div>';
  aceiteRedesenhaCom(el,h);
  J.sigDes=aceiteFormSig(J);
  // enquanto a foto sobe, os campos ficam desligados; o valor fica nos campos e aceiteRespostaLe o lê de volta. O redesenho seguinte religa
  if(J.subindo)Array.prototype.forEach.call(el.querySelectorAll('input,select,textarea'),function(i){i.disabled=true});
}
// só os avisos e o botão (digitar não redesenha, para não tirar o foco nem o cursor)
function aceiteRespostaParcial(){
  var J=AR,el=$('#aceite-resposta');if(!J||!el)return;
  var a=$('#ar-aviso');if(a)a.innerHTML=aceiteRespostaAvisoHTML(J);
  var f=$('#ar-falta');if(f)f.innerHTML=aceiteFaltaHTML(aceiteRespostaFalta(J));
  var er=$('#ar-erro');if(er)er.innerHTML=aceiteErroBanner(J,aceiteAcaoAviso('responder',aceiteAtual(J.id)));
  var b=$('#ar-enviar');if(b){b.disabled=!!J.enviando||!aceiteOnline()||!!aceiteAcaoAviso('responder',aceiteAtual(J.id))||aceiteTravado(J);b.textContent=aceiteRotuloForm(J,'Registrar')}
}
function aceiteRespostaEnvia(){
  var J=AR;if(!J||J.enviando||!aceiteFormAberta(J))return;
  aceiteRespostaLe(J);
  if(!aceiteOnline()){J.erro=ACEITE_SEM_CONEXAO;J.erroValida=false;aceiteRespostaDesenha();return}
  if(aceiteAcaoAviso('responder',aceiteAtual(J.id))){aceiteRespostaDesenha();return}
  var f=aceiteRespostaFalta(J);
  if(f){J.erro=f;J.erroValida=true;aceiteRespostaDesenha();return}
  // a foto ainda não subiu: antes de subir, confere se o pedido mudou; depois de subir, registra (aceiteFotoSubiu)
  if(J.foto&&!J.fotoId){
    var atual=aceiteAtual(J.id);
    if((Number(atual.v)||0)!==J.v){J.v=Number(atual.v)||0;J.erro='Este pedido mudou. Confira e registre de novo.';J.erroValida=false;aceiteRespostaDesenha();return}
    aceiteFotoSobe(J);return
  }
  aceiteRespostaManda(J);
}
// corpo do registro, com a chave (a chave muda quando o corpo muda: aceiteChaveEnvio)
function aceiteRespostaManda(J){
  var corpo={id:J.id,v:J.v,tipo:J.tipo,pessoa:J.pessoa==='outra'?'outra':Number(J.pessoa),canal:J.canal,
    respondeuEm:new Date(J.quando).toISOString(),textoCliente:J.texto,audio:J.audio,depoisDoEnvio:true,citaPedido:true};
  if(J.pessoa==='outra'){corpo.quem=J.quem.trim();corpo.vinculo=J.vinculo;if(J.telefone.trim())corpo.telefone=J.telefone.trim()}
  if(J.foto&&J.fotoId)corpo.comprovante=J.fotoId;
  else if(String(J.semFoto||'').trim())corpo.semComprovante=String(J.semFoto).trim();
  corpo.chave=aceiteChaveEnvio(J,corpo);
  clearTimeout(J.t);J.espera=false;
  J.enviando=true;J.erro='';aceiteRespostaDesenha();
  aceiteEnvia('/api/aceite/resposta',corpo).then(function(r){aceiteFormTrata(J,r)});
}
// bloco "Foto da conversa": a foto mora em AR.foto (não no campo); sem foto, o motivo. Obrigatório só no WhatsApp
function aceiteFotoHTML(J){
  var h='<h3>'+(J.canal==='whatsapp'?'Foto da conversa':'Foto da conversa (opcional)')+'</h3>';
  if(J.foto){
    h+='<div class="pl aceite-pl"><span class="pl-t"><b>'+esc(J.foto.name||'foto')+'</b><span class="small muted">'+esc(tamTxt(J.foto.size||0))+'</span></span>'+
      '<button type="button" class="btn sm" id="aceite-foto-tirar" data-action="aceite-foto-tirar"'+(J.enviando?' disabled':'')+'>Tirar</button></div>';
  }else{
    h+='<label class="btn sm aceite-foto-rot">Anexar foto da conversa<input type="file" id="ar-foto" class="aceite-foto-in" accept="image/jpeg,image/png,image/webp,application/pdf"'+(J.enviando?' disabled':'')+'></label>';
    h+='<p class="small muted">Recorte a imagem para mostrar só a conversa deste pedido. Só o escritório vê.</p>';
    h+=fld('ar-semfoto','Se não tem a foto, escreva por quê','<input id="ar-semfoto" type="text" maxlength="200" value="'+esc(J.semFoto||'')+'">');
  }
  return h;
}
// escolheu um arquivo: só guarda se for foto (JPG, PNG, WebP) ou PDF; o servidor decide pela extensão
function aceiteFotoEscolhe(J,input){
  var f=input.files&&input.files[0];input.value='';
  if(!f||J.enviando)return;
  var m=/\.([^.]+)$/.exec(f.name||''),ext=m?m[1].toLowerCase():'';
  // sem extensão conhecida, mas com tipo de foto ou PDF: guarda com a extensão do tipo (o servidor decide pela extensão)
  if(!ACEITE_ARQ_TIPOS.test(ext)&&ACEITE_MIME_EXT[f.type]){ext=ACEITE_MIME_EXT[f.type];f=new File([f],'conversa.'+ext,{type:f.type})}
  if(!ACEITE_ARQ_TIPOS.test(ext)){J.erro='Use uma foto (JPG, PNG ou WebP) ou um PDF.';J.erroValida=true;aceiteRespostaDesenha();return}
  if(J.fotoId)aceiteFotoApaga(J.fotoId);
  J.fotoId='';J.foto=f;J.erro='';J.erroValida=false;
  aceiteRespostaDesenha();
  var t=$('#aceite-foto-tirar');if(t)t.focus();
}
// tirar a foto: se já subiu, apaga o arquivo (em silêncio); o motivo sem foto continua no campo
function aceiteFotoTira(J){
  if(!J||J.enviando)return;
  if(J.fotoId)aceiteFotoApaga(J.fotoId);
  J.fotoId='';J.foto=null;J.erro='';J.erroValida=false;
  aceiteRespostaDesenha();
  var a=$('#ar-foto');if(a)a.focus();
}
// apaga um arquivo que não ficou preso a um pedido. Em silêncio: falha não vira erro na tela
function aceiteFotoApaga(id){
  if(!id||!window.KlNet||!window.KlNet.api)return;
  window.KlNet.api('DELETE','/api/arquivo/'+encodeURIComponent(id)).then(function(){},function(){});
}
// sobe a foto escolhida, só quando a pessoa tocou em Registrar
function aceiteFotoSobe(J){
  clearTimeout(J.t);J.espera=false; // a espera do 409 não pode trocar J.v calada durante a subida
  J.enviando=true;J.subindo=true;J.erro='';aceiteRespostaDesenha();
  window.KlNet.enviar(J.foto).then(function(r){aceiteFotoSubiu(J,r)},function(){aceiteFotoSubiu(J,{status:0,json:null})});
}
// volta da subida: registra só se a janela segue aberta, o pedido não mudou e o que falta está preenchido
function aceiteFotoSubiu(J,r){
  J.subindo=false;
  var st=r.status,j=r.json||{};
  if(!(st===200&&j.id)){
    J.enviando=false;
    // sem resposta: com conexão, a frase que manda escolher o arquivo outra vez; sem conexão, a frase de sempre
    if(st===0)J.erro=aceiteOnline()?'Não foi possível enviar a foto. Tente de novo ou escolha o arquivo outra vez.':ACEITE_SEM_CONEXAO;
    else J.erro=aceiteMensagem(r,'Não foi possível enviar a foto. Tente de novo.');
    if(aceiteFormAberta(J))aceiteRespostaDesenha();else toast('A resposta do pedido nº '+J.n+' não foi registrada: a foto não subiu.',true);
    return;
  }
  J.fotoId=String(j.id);
  // janela fechada: não registra, apaga a foto que acabou de subir e avisa
  if(!aceiteFormAberta(J)){
    aceiteFotoApaga(J.fotoId);J.fotoId='';J.enviando=false;
    toast('A resposta do pedido nº '+J.n+' não foi registrada: a janela foi fechada antes de a foto terminar de subir.',true);
    return;
  }
  var d=aceiteAtual(J.id),av=aceiteAcaoAviso('responder',d);
  // o pedido mudou enquanto a foto subia (estado ou versão): não registra e apaga a foto, para não ficar presa
  if(av||(Number(d.v)||0)!==J.v){
    var mudou=!av;
    aceiteFotoApaga(J.fotoId);J.fotoId='';J.enviando=false;
    if(mudou){J.v=Number(d.v)||0;J.erro='Este pedido mudou enquanto a foto subia. Confira e registre de novo.';J.erroValida=false}
    aceiteRespostaDesenha();
    return;
  }
  aceiteRespostaLe(J);
  var f=aceiteRespostaFalta(J);
  // a foto subiu, mas falta algo para registrar: apaga a foto (órfã) e a nova tentativa sobe de novo
  if(f){aceiteFotoApaga(J.fotoId);J.fotoId='';J.enviando=false;J.erro=f;J.erroValida=true;aceiteRespostaDesenha();return}
  aceiteRespostaManda(J);
}
// a foto da conversa de uma resposta (link Ver) ou o motivo de não ter; r é a resposta do pedido
function aceiteFotoLinhaHTML(r){
  var c=r&&r.comprovante;
  // o servidor não grava o tipo: a extensão é a do próprio id (hex.ext)
  if(c&&c.id){
    var ext=String(c.id).indexOf('.')>=0?String(c.id).split('.').pop():'';
    return '<div class="small">Foto da conversa <a class="btn sm" href="'+esc(window.arquivoUrl(c.id,'foto-da-conversa'+(ext?'.'+ext:'')))+'" target="_blank" rel="noopener">Ver</a></div>';
  }
  // o motivo que já termina em ponto, ponto de exclamação ou de interrogação não ganha outro ponto
  var m=r&&r.semComprovante?String(r.semComprovante).trim():'';
  return '<div class="small">'+esc(m?'Sem foto da conversa: '+m+(/[.!?]$/.test(m)?'':'.'):'Sem foto da conversa.')+'</div>';
}
/* ----- Cancelar e anular (janela de motivo) ----- */
function aceiteCancelar(id){aceiteAbreMotivo('cancelar',id)}
function aceiteAnular(id){aceiteAbreMotivo('anular',id)}
function aceiteAbreMotivo(acao,id){
  var m=aceiteAbreChecagem(acao,id);if(m){toast(m,true);return}
  var d=aceiteAtual(id);
  AR=null;
  AM={acao:acao,id:id,pid:d.projetoId,n:d.n,v:Number(d.v)||0,chave:window.KlNet.novaChave(),sig:null,motivo:'',enviando:false,erro:'',espera:false,t:null};
  openModal('<div id="aceite-motivo"></div>');
  aceiteMotivoDesenha();
  aceiteFocaPrimeiro('#aceite-motivo');
}
function aceiteMotivoLe(J){var c=$('#am-motivo');if(c)J.motivo=c.value}
function aceiteMotivoFalta(J){
  if(!J.motivo.trim())return 'Escreva o motivo.';
  if(Array.from(J.motivo.trim()).length>200)return 'O motivo leva até 200 letras.';
  return '';
}
function aceiteMotivoDesenha(){
  var el=$('#aceite-motivo');if(!el||!AM)return;
  var J=AM,d=aceiteAtual(J.id),on=aceiteOnline(),av=aceiteAcaoAviso(J.acao,d),canc=J.acao==='cancelar',
      txt=canc?'O pedido nº '+J.n+' deixa de valer. Ele continua no histórico.':'A resposta errada fica no histórico. Depois você registra a certa neste mesmo pedido.',
      h='<h2 id="am-titulo">'+(canc?'Cancelar pedido':'Anular resposta')+'</h2><p class="lead">'+aceiteNomeProjeto(J.pid)+' · pedido nº '+J.n+'</p><div data-passo="motivo"><p>'+esc(txt)+'</p>';
  if(av)h+='<div class="banner warn" role="alert">'+esc(av)+'</div>';
  h+=fld('am-motivo','Motivo','<textarea id="am-motivo" maxlength="200" rows="3">'+esc(J.motivo)+'</textarea>');
  h+='<div id="am-erro">'+aceiteErroBanner(J,av)+'</div><div id="am-falta">'+aceiteFaltaHTML(aceiteMotivoFalta(J))+'</div>';
  h+='<div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Fechar</button><button type="button" class="btn primary" id="am-enviar" data-action="aceite-motivo-enviar"'+((J.enviando||!on||av||aceiteTravado(J))?' disabled':'')+'>'+aceiteRotuloForm(J,canc?'Confirmar cancelamento':'Confirmar anulação')+'</button></div></div>';
  aceiteRedesenhaCom(el,h);
  J.sigDes=aceiteFormSig(J);
}
function aceiteMotivoParcial(){
  var J=AM,el=$('#aceite-motivo');if(!J||!el)return;
  var f=$('#am-falta');if(f)f.innerHTML=aceiteFaltaHTML(aceiteMotivoFalta(J));
  var er=$('#am-erro');if(er)er.innerHTML=aceiteErroBanner(J,aceiteAcaoAviso(J.acao,aceiteAtual(J.id)));
  var b=$('#am-enviar');if(b){b.disabled=!!J.enviando||!aceiteOnline()||!!aceiteAcaoAviso(J.acao,aceiteAtual(J.id))||aceiteTravado(J);b.textContent=aceiteRotuloForm(J,J.acao==='cancelar'?'Confirmar cancelamento':'Confirmar anulação')}
}
function aceiteMotivoEnvia(){
  var J=AM;if(!J||J.enviando||!aceiteFormAberta(J))return;
  aceiteMotivoLe(J);
  if(!aceiteOnline()){J.erro=ACEITE_SEM_CONEXAO;J.erroValida=false;aceiteMotivoDesenha();return}
  if(aceiteAcaoAviso(J.acao,aceiteAtual(J.id))){aceiteMotivoDesenha();return}
  var f=aceiteMotivoFalta(J);
  if(f){J.erro=f;J.erroValida=true;aceiteMotivoDesenha();return}
  var corpo={id:J.id,v:J.v,motivo:J.motivo.trim()};
  corpo.chave=aceiteChaveEnvio(J,corpo);
  clearTimeout(J.t);J.espera=false;
  J.enviando=true;J.erro='';aceiteMotivoDesenha();
  aceiteEnvia('/api/aceite/'+J.acao,corpo).then(function(r){aceiteFormTrata(J,r)});
}

/* ----- comum às duas janelas ----- */
function aceiteFormDesenha(J){if(J===AR)aceiteRespostaDesenha();else aceiteMotivoDesenha()}
function aceiteFormLe(J){if(J===AR)aceiteRespostaLe(J);else aceiteMotivoLe(J)}
function aceiteFormParcial(J){if(J===AR)aceiteRespostaParcial();else aceiteMotivoParcial()}
function aceiteFormEl(J){return J===AR?'#aceite-resposta':'#aceite-motivo'}
function aceiteFormAberta(J){return (J===AR||J===AM)&&!!$(aceiteFormEl(J))}
// digitar só atualiza os avisos; marcar a pessoa ou o áudio redesenha (o foco volta ao campo)
function aceiteFormEvento(e){
  var t=e.target;if(!t||!t.closest)return;
  var J=null;
  if(AR&&t.closest('#aceite-resposta'))J=AR;else if(AM&&t.closest('#aceite-motivo'))J=AM;
  if(!J)return;
  aceiteFormLe(J);
  if(J.erroValida){J.erro='';J.erroValida=false}
  if(e.type==='change'&&t.id==='ar-foto'&&J===AR){aceiteFotoEscolhe(J,t);return}
  if(e.type!=='input'&&(t.name==='ar-pessoa'||t.id==='ar-audio'||t.id==='ar-canal'))aceiteFormDesenha(J);
  else aceiteFormParcial(J);
}
document.addEventListener('input',aceiteFormEvento);
document.addEventListener('change',aceiteFormEvento);
// relê v quando o pedido chega com outro número (409 e espera); o que a pessoa já digitou fica
function aceiteRelerV(J){
  if(!aceiteFormAberta(J)){if(J===AR)AR=null;else if(J===AM)AM=null;return}
  aceiteFormLe(J);
  var d=aceiteAtual(J.id);if(d)J.v=Number(d.v)||0;
  aceiteFormDesenha(J);
}
function aceiteFormRele(){
  var J=AR||AM;if(!J)return;
  if(!aceiteFormAberta(J)){if(J===AR)AR=null;else AM=null;return}
  if(J.enviando)return; // enquanto envia, dado novo não redesenha (a resposta do envio é que manda)
  // a foto subiu, mas o pedido não aceita mais resposta: apaga, senão ela sobra no servidor. Se já entrou em um pedido, o servidor recusa (409)
  if(J===AR&&J.fotoId&&aceiteAcaoAviso('responder',aceiteAtual(J.id))){aceiteFotoApaga(J.fotoId);J.fotoId=''}
  if(aceiteFormSig(J)!==J.sigDes){aceiteFormLe(J);aceiteFormDesenha(J)}
}
// 200 guarda o pedido e fecha a janela (reabre a lista de arquivos só se a janela ainda estava aberta); 409 espera o dado novo e relê v; 400 e 422 trocam a chave; 5xx ou sem resposta mantém a chave
function aceiteFormTrata(J,r){
  J.enviando=false;J.erroValida=false;
  var st=r.status,j=r.json||{},aberta=aceiteFormAberta(J);
  if(st===200&&j.pedido){
    aceiteGuarda(j.id||J.id,j.pedido);
    if(AR===J)AR=null;
    if(AM===J)AM=null;
    if(aberta){closeModal();modalArquivos(J.pid)}
    var est=j.pedido.estado;
    toast(est==='cancelado'?'Pedido nº '+J.n+' cancelado.':est==='anulado'?'Resposta anulada.':'Resposta registrada.');
    return;
  }
  if(st===0||st>=500)J.erro=aberta?ACEITE_SEM_RESPOSTA_GRAVA:ACEITE_SEM_CONFIRMA;
  else if(st===409){
    J.erro=aceiteMensagem(r,'Este pedido mudou enquanto você olhava. Confira e tente de novo.');
    J.chave=window.KlNet.novaChave();J.sig=null;
    // só relê e espera se a janela ainda é a aberta; se não, a mensagem vai no toast
    if(aberta){J.enviado=J.v;aceiteRelerV(J);aceiteEspera(J)}
    window.KlNet.agora();
  }
  else if(st===400||st===422){J.chave=window.KlNet.novaChave();J.sig=null;J.erro=aceiteMensagem(r,'Não foi possível registrar. Confira e tente de novo.')}
  else J.erro=aceiteMensagem(r,'Não foi possível registrar. Confira e tente de novo.');
  if(J.fotoId&&[400,403,404,409,422].indexOf(st)>=0){aceiteFotoApaga(J.fotoId);J.fotoId=''}
  if(aceiteFormAberta(J))aceiteFormDesenha(J);else toast(J.erro,true);
}
function aceiteConexao(){aceiteRedesenha();aceiteJanelaRele();aceiteFormRele();avRele()}
document.addEventListener('change',function(e){
  var t=e.target;if(!AJ||!t||!t.closest||!t.closest('#aceite-janela'))return;
  aceiteJanelaLe(AJ);aceiteJanelaParcial();
});
// digitar o nome, o vínculo ou o telefone de quem mais pode responder: só atualiza o aviso e o botão, sem redesenhar
document.addEventListener('input',function(e){
  var t=e.target;if(!AJ||!t||!t.closest||!t.closest('#aceite-janela')||String(t.id||'').indexOf('aceite-pes-')!==0)return;
  aceiteJanelaLe(AJ);aceiteJanelaParcial();
});
