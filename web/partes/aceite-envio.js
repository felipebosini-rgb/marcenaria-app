/* ----- janela "Enviar ao cliente" (contrato PR 2): quem manda é a pessoa, pelo WhatsApp comum; a rota /api/aceite/enviado só anota o envio ----- */
var AV=null; // janela "Enviar ao cliente" aberta, ou null
var AV_MB_MAX=50*1024*1024; // acima disso a janela não busca os arquivos para o compartilhamento
var AV_MIME={pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'};
var AV_PREP_FALHOU='Não deu para preparar o compartilhamento. Baixe os arquivos.';
var AV_SEM_TEL='Sem telefone no pedido. O WhatsApp abre e você escolhe o contato.';
var AV_PAUSA_MS=1500; // depois de anotar, Marcar fica desligado este tempo: um clique duplo não grava dois envios
var AV_FOI_ANOTADO='Há um envio novo na lista. Confira se é o seu.';// o envio apareceu na sincronização enquanto a resposta estava perdida: aviso, sem alarme
function aceiteEnvios(d){return d&&Array.isArray(d.envios)?d.envios:[]}
// o último envio do pedido ('' se não há): a referência para saber se um envio é novo
function avUltimoEm(d){var en=aceiteEnvios(d);return en.length?String(en[en.length-1].em||''):''}
// a lista tem um envio mais novo que o último que a janela viu ao marcar: a resposta perdida já foi gravada
function avSincAnotou(J){return avUltimoEm(aceiteAtual(J.id))>(J.ultimoEm||'')}
// fecha a janela de envio: cancela a busca dos arquivos (closeModal, outra janela de envio e a volta para os arquivos usam isto)
function avFecha(){
  if(AV&&AV.ctl)AV.ctl.abort();
  AV=null;
}
// o pedido aberto da lista (só pode haver um)
function aceiteAbertoDo(L){for(var i=0;i<L.length;i++)if(L[i]&&L[i].estado==='aberto')return L[i];return null}
// uma linha de envio: para quem, quando, por quem e para qual número
function avEnvioTxt(e){return 'Enviado a '+(e.nome||'-')+' em '+axData(e.em)+', por '+(e.por||'-')+', para '+(e.numero?fmtTel(e.numero):'sem telefone')+'.'}
// só o pedido aberto aceita envio: sem ele, a janela avisa e desliga o que manda ou anota
function avAberto(J){var d=aceiteAtual(J.id);return !!d&&d.estado==='aberto'}
// telefone da pessoa escolhida (55 + DDD + número), '' se não há
function avTel(J){var d=aceiteAtual(J.id),q=d&&Array.isArray(d.pessoas)?d.pessoas[J.pessoa]:null;return q&&q.telefone?String(q.telefone):''}
// link do WhatsApp: com o telefone da pessoa; sem ele, a pessoa escolhe o contato
function avLink(J){var d=aceiteAtual(J.id)||{};return 'https://wa.me/'+avTel(J)+'?text='+encodeURIComponent(d.texto||'')}
function avAbre(id){
  var d=aceiteAtual(id);
  if(!d||!S.canWrite||window.KL_CAMPO)return;
  avFecha(); // a janela anterior (se ficou viva) para a busca dela
  AV={id:id,pid:d.projetoId,n:d.n,pessoa:0,chave:null,sig:null,enviando:false,erro:'',est409:false,prep:'',files:null,busca:0,html:'',ctl:null,pausa:false,compartilhando:false,ultimoEm:'',foco:false};
  openModal('<div id="aceite-envio"></div>');
  avDesenha();
  aceiteFocaPrimeiro('#aceite-envio');
  avPrepara(AV);
}
// busca os arquivos para o compartilhamento: só com navigator.canShare e até 50 MB; erro ou resposta que não é 200 deixa a frase e nenhum botão
function avPrepara(J){
  var d=aceiteAtual(J.id);
  if(!d||!navigator.canShare)return;
  var arqs=Array.isArray(d.arquivos)?d.arquivos:[];
  var tam=arqs.reduce(function(s,a){return s+(Number(a.tamanho)||0)},0);
  if(!arqs.length||tam>AV_MB_MAX)return;
  if(J.ctl)J.ctl.abort(); // uma busca anterior não termina depois desta
  J.ctl=typeof AbortController==='function'?new AbortController():null;
  var sinal=J.ctl?{signal:J.ctl.signal}:undefined;
  var rodada=++J.busca;
  J.prep='busca';J.files=null;avDesenha();
  Promise.all(arqs.map(function(a){
    return fetch(window.arquivoUrl(a.id,a.nome),sinal).then(function(r){
      if(r.status!==200)throw new Error('resposta '+r.status);
      return r.blob();
    }).then(function(b){return new File([b],a.nome,{type:AV_MIME[a.tipo]||b.type||'application/octet-stream'})});
  })).then(function(files){
    if(AV!==J||J.busca!==rodada)return;
    var pode=false;
    try{pode=!!navigator.canShare({files:files})}catch(e){pode=false}
    J.files=pode?files:null;J.prep=pode?'pronto':'nao';
    avDesenha();
  },function(){
    if(AV!==J||J.busca!==rodada)return;
    J.files=null;J.prep='falhou';avDesenha();
  });
}
// a janela inteira, do pedido que está na tela agora (dado novo redesenha; o arquivo preparado fica)
function avHTML(J){
  var d=aceiteAtual(J.id),on=aceiteOnline(),abre=!!d&&d.estado==='aberto',u=aceiteUltimo(aceiteDoProjeto(J.pid)),
      pessoas=d&&Array.isArray(d.pessoas)?d.pessoas:[],arqs=d&&Array.isArray(d.arquivos)?d.arquivos:[],envios=aceiteEnvios(d),
      sel=pessoas[J.pessoa]||{},tel=avTel(J),coarse=!!(window.matchMedia&&matchMedia('(pointer:coarse)').matches);
  var h='<h2 id="av-titulo" tabindex="-1">Enviar ao cliente</h2><p class="lead">'+aceiteNomeProjeto(J.pid)+' · pedido nº '+J.n+'</p>';
  h+='<div id="av-aviso">'+(!d?'<div class="banner warn" role="alert">Este pedido não existe mais.</div>':abre?'':'<div class="banner warn" role="alert">'+esc(aceiteEstadoFrase(d,u))+'</div>')+'</div>';
  h+='<h3>Para</h3>';
  if(pessoas.length>1)h+=pessoas.map(function(q,i){q=q||{};return '<label class="pl aceite-pl"><input type="radio" name="av-pessoa" value="'+i+'"'+(J.pessoa===i?' checked':'')+'><span class="pl-t"><b>'+esc(q.nome||'')+'</b><span class="small muted">'+esc((ACEITE_VINCULO[q.vinculo]||q.vinculo||'')+(q.telefone?' · '+fmtTel(q.telefone):''))+'</span></span></label>'}).join('');
  else h+='<p>'+esc(sel.nome||'')+(tel?' · '+esc(fmtTel(tel)):'')+'</p>';
  if(!tel)h+='<p class="small">'+esc(AV_SEM_TEL)+'</p>';
  h+='<h3>1. Mande os arquivos</h3>';
  h+='<ul id="av-arquivos" style="list-style:none;margin:0;padding:0">'+arqs.map(function(a){return '<li class="pl"><span class="pl-t"><b>'+esc(a.nome)+'</b></span> <a class="btn sm" href="'+esc(window.arquivoUrl(a.id,a.nome,true))+'" download="'+esc(a.nome)+'">Baixar</a></li>'}).join('')+'</ul>';
  if(J.prep==='busca')h+='<div class="card-actions"><button type="button" class="btn sm" id="av-compartilhar" disabled>Preparando os arquivos…</button></div>';
  else if(J.prep==='pronto')h+='<div class="card-actions"><button type="button" class="btn sm primary" id="av-compartilhar" data-action="av-compartilhar"'+(abre?'':' disabled')+'>Compartilhar arquivos</button></div>';
  if(!coarse)h+='<p class="small">Baixe e arraste para a conversa do WhatsApp.</p>';
  h+='<p class="small" id="av-prep">'+(J.prep==='falhou'?esc(AV_PREP_FALHOU):'')+'</p>';
  h+='<h3>2. Mande a mensagem</h3>';
  h+='<textarea id="av-texto" readonly rows="8">'+esc(d?(d.texto||''):'')+'</textarea>';
  h+='<div class="card-actions"><button type="button" class="btn sm" id="av-copiar" data-action="av-copiar">Copiar mensagem</button>';
  h+=abre?'<a class="btn sm" id="av-wa" data-action="av-wa" href="'+esc(avLink(J))+'" target="_blank" rel="noopener">Abrir WhatsApp</a>':'<a class="btn sm disabled" id="av-wa" data-action="av-wa" aria-disabled="true">Abrir WhatsApp</a>';
  h+='</div>';
  h+='<h3>3. Anote o envio</h3><p>O sistema não envia sozinho. Depois de mandar, marque aqui.</p>';
  h+='<ul id="av-envios" style="list-style:none;margin:0 0 8px;padding:0">'+(envios.length?envios.map(function(x){return '<li class="small">'+esc(avEnvioTxt(x))+'</li>'}).join(''):'<li class="small muted">Nenhum envio anotado ainda.</li>')+'</ul>';
  h+='<div id="av-erro">'+(J.erro?(J.erro===AV_FOI_ANOTADO?'<p class="small" role="status">'+esc(J.erro)+'</p>':'<div class="banner warn" role="alert">'+esc(J.erro)+'</div>'):'')+(on?'':'<p class="small">'+esc(ACEITE_SEM_CONEXAO)+'</p>')+'</div>';
  h+='<div class="actions"><span class="sp"></span><button type="button" class="btn" id="av-voltar" data-action="av-voltar">Voltar aos arquivos</button><button type="button" class="btn primary" id="av-marcar" data-action="av-marcar"'+(J.enviando||J.pausa||!on||!abre||J.est409?' disabled':'')+'>'+(J.enviando?'Anotando…':envios.length?'Marcar outro envio':'Marcar como enviado')+'</button></div>';
  return h;
}
// desenha a janela só quando o que ela mostra mudou; o foco e o campo que a pessoa usa ficam
function avDesenha(){
  var J=AV,el=$('#aceite-envio');if(!J||!el)return;
  var h=avHTML(J);
  if(h===J.html)return;
  J.html=h;
  aceiteRedesenhaCom(el,h);
}
function avFocaTitulo(){var t=$('#av-titulo');if(t)t.focus({preventScroll:true})}
// compartilha com o clique: nada pode vir antes do navigator.share (o navegador exige o gesto)
function avCompartilha(){
  var J=AV;if(!J||!J.files||!avAberto(J)||J.compartilhando)return; // segundo toque, com o primeiro aberto, não faz nada
  J.compartilhando=true;
  var p;
  try{p=navigator.share({files:J.files})}catch(e){p=Promise.reject(e)}
  Promise.resolve(p).then(function(){J.compartilhando=false},function(e){
    J.compartilhando=false;
    if(e&&e.name==='AbortError')return; // a pessoa desistiu: silêncio
    toast('Não deu para compartilhar. Baixe os arquivos e anexe na conversa.',true);
  });
}
// volta para a lista de arquivos do projeto (o quadro da aprovação aparece lá); Esc e clique fora continuam fechando
function avVoltaArquivos(){
  var J=AV;if(!J)return;
  var pid=J.pid;
  closeModal();
  modalArquivos(pid);
}
function avCopia(){
  var J=AV;if(!J)return;var d=aceiteAtual(J.id);if(!d)return;
  copiarTexto(d.texto||'').then(function(ok){toast(ok?'Mensagem copiada.':'Não consegui copiar. Selecione o texto e copie.',!ok)});
}
// como listaWa: o link do WhatsApp só serve para texto curto; acima do limite, copia a mensagem e avisa
function avWa(e){
  var J=AV;if(!J)return;
  if(!avAberto(J)){if(e)e.preventDefault();return}
  var d=aceiteAtual(J.id)||{};
  if(encodeURIComponent(d.texto||'').length<=LISTA_LINK_MAX)return;
  if(e)e.preventDefault();
  copiarTexto(d.texto||'').then(function(ok){toast(ok?'A mensagem é grande demais para o link. Foi copiada: cole na conversa.':'A mensagem é grande demais para o link. Copie o texto e cole na conversa.',!ok)});
}
// anota o envio que a pessoa já fez: uma chave por envio; sem resposta, o clique seguinte usa a mesma chave
function avMarca(){
  var J=AV;if(!J||J.enviando||J.pausa||!$('#aceite-envio'))return;
  if(!aceiteOnline()){J.erro=ACEITE_SEM_CONEXAO;avDesenha();return}
  if(!avAberto(J)){avDesenha();return}
  // o último envio que a pessoa vê agora: se a resposta trouxer o mesmo, o servidor só devolveu o que já estava gravado
  J.ultimoEm=avUltimoEm(aceiteAtual(J.id));
  J.foco=!!(document.activeElement&&document.activeElement.id==='av-marcar');
  var corpo={id:J.id,pessoa:J.pessoa};
  corpo.chave=aceiteChaveEnvio(J,corpo);
  J.enviando=true;J.erro='';avDesenha();
  aceiteEnvia('/api/aceite/enviado',corpo).then(function(r){avRespostaMarca(J,r)});
}
// 200 guarda o pedido e a janela continua aberta, com o envio; 409 desliga Marcar; 5xx ou sem resposta mantém a chave
function avRespostaMarca(J,r){
  J.enviando=false;
  var st=r.status,j=r.json||{},aberta=AV===J&&!!$('#aceite-envio');
  // a chave só troca com 200, 400, 409 e 422; 401, 403, 404, 408, 413, 429, falha de rede e 5xx mantêm a chave
  if(st===200||st===400||st===409||st===422){J.chave=null;J.sig=null}
  if(st===200&&j.pedido){
    var repetido=!!J.ultimoEm&&avUltimoEm(j.pedido)===J.ultimoEm;
    J.erro='';
    aceiteGuarda(j.id||J.id,j.pedido);
    J.pausa=true; // clique duplo: Marcar fica desligado um pouco depois do 200
    setTimeout(function(){if(AV===J){J.pausa=false;avDesenha()}},AV_PAUSA_MS);
    if(aberta){avDesenha();avFocaDepois(J)}
    toast(repetido?'Este envio já estava anotado. Se mandou de novo, marque outra vez.':'Envio anotado.');
    return;
  }
  if(st===0||st>=500)J.erro=aberta?(avSincAnotou(J)?AV_FOI_ANOTADO:ACEITE_SEM_RESPOSTA_GRAVA):ACEITE_SEM_CONFIRMA;
  else if(st===409){J.est409=true;J.erro=aceiteMensagem(r,'Este pedido não está mais aberto.');window.KlNet.agora()}
  else J.erro=aceiteMensagem(r,'Não foi possível anotar o envio. Confira e tente de novo.');
  if(aberta){avDesenha();avFocaDepois(J)}else toast(J.erro,true);
}
// depois da resposta, o foco volta a Marcar se era dele e está ligado; senão, ao título
// só move o foco se ele se perdeu (a tela foi redesenhada e ficou no corpo da página); sem preventScroll, a janela pulava para o alto
function avFocaDepois(J){
  if(AV!==J||!$('#aceite-envio'))return;
  var a=document.activeElement;
  if(!a||a===document.body||!$('#aceite-envio').contains(a)){
    var b=$('#av-marcar');
    if(J.foco&&b&&!b.disabled)b.focus({preventScroll:true});else avFocaTitulo();
  }
  J.foco=false;
}
// dado novo ou conexão: relê o pedido e redesenha; o arquivo preparado e a pessoa escolhida ficam
function avRele(){
  var J=AV;if(!J)return;
  if(!$('#aceite-envio')){avFecha();return}
  if(J.enviando)return; // com envio em curso, a resposta do envio é que redesenha
  // resposta perdida com a chave ainda na janela, e a sincronização trouxe um envio mais novo: o erro vira aviso, a chave fica
  if(J.sig&&avSincAnotou(J))J.erro=AV_FOI_ANOTADO;
  avDesenha();
}
document.addEventListener('change',function(e){
  var t=e.target;if(!AV||!t||!t.closest||!t.closest('#aceite-envio')||t.name!=='av-pessoa')return;
  AV.pessoa=Number(t.value)||0;avDesenha();
});
