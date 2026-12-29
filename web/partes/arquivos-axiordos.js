/* ----- arquivos do projeto ----- */
var ICONE={skp:'SketchUp',layout:'LayOut',pdf:'PDF',jpg:'Imagem',jpeg:'Imagem',png:'Imagem',webp:'Imagem',dwg:'DWG',dxf:'DXF',obj:'3D',dae:'3D',csv:'Planilha',xlsx:'Planilha',zip:'ZIP'};
function tamTxt(b){return b>1048576?n2(b/1048576,1)+' MB':n2(b/1024,0)+' KB'}
function modalArquivos(pid){
  var p=projById(pid);if(!p)return;
  var L=p.arquivos||[];
  openModal('<h2>Arquivos do projeto</h2><p class="lead">'+esc(p.nome)+' · '+esc(nomeCliente(p.clienteId))+'</p>'+axQuadro(p)+aceiteQuadro(p)+
    (L.length?L.map(function(a){
      var ver=/^(pdf|jpg|jpeg|png|webp)$/.test(a.tipo);
      return '<div class="pl"><span class="pl-t"><b>'+esc(a.nome)+'</b><span class="small muted">'+(ICONE[a.tipo]||a.tipo)+' · '+tamTxt(a.tamanho||0)+' · '+fmtDate(a.enviadoEm)+'</span></span>'+
        ((a.tipo==='skp'||a.tipo==='layout')&&!naNuvem()?'<button class="btn sm primary" data-action="arq-abrir-pc" data-id="'+esc(a.id)+'" data-nome="'+esc(a.nome)+'">Abrir no SketchUp</button>':'')+
        (ver?'<a class="btn sm" href="'+esc(window.arquivoUrl(a.id,a.nome))+'" target="_blank" rel="noopener">Ver</a>':'')+
        '<a class="btn sm" href="'+esc(window.arquivoUrl(a.id,a.nome,true))+'" download="'+esc(a.nome)+'">Baixar</a>'+
        (aceiteDoArquivo(pid,a.id)?aceiteNoPedido(pid,a.id):(S.canWrite?'<button class="btn sm" data-action="arq-del" data-p="'+esc(pid)+'" data-id="'+esc(a.id)+'" aria-label="Remover">×</button>':''))+'</div>';
    }).join(''):'<div class="sec-empty">Nenhum arquivo. Envie o projeto do SketchUp e, para o celular da obra, o PDF do LayOut ou as imagens das cenas.</div>')+
    (S.canWrite?'<div class="actions"><label class="btn primary">Enviar arquivos<input type="file" id="arq-in" data-p="'+esc(pid)+'" multiple hidden accept=".skp,.layout,.pdf,.jpg,.jpeg,.png,.webp,.dwg,.dxf,.obj,.dae,.csv,.xlsx,.zip"></label><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Fechar</button></div>':'')+
    '<p class="hint">O celular da obra não abre arquivos do SketchUp no Android (a Trimble tirou o SketchUp Viewer da loja). Para a obra, envie também o PDF do LayOut ou as imagens das cenas.</p>');
}
async function arqEnvia(pid,files){
  var novos=[];
  for(var i=0;i<files.length;i++){
    toast('Enviando '+(i+1)+' de '+files.length+': '+files[i].name+'…',true);
    try{
      var r=await window.KlNet.enviar(files[i]);
      if(r.status===200&&r.json)novos.push(r.json);else toast((r.json&&r.json.mensagem)||'Não foi possível enviar '+files[i].name+'.',true);
    }catch(e){toast('Sem conexão com o servidor. O arquivo não foi enviado.',true);break}
  }
  if(novos.length){
    var p=projById(pid);
    await save(function(){return db.doc('projetos/'+pid).update({arquivos:(p.arquivos||[]).concat(novos)})},novos.length+(novos.length>1?' arquivos enviados.':' arquivo enviado.'));
    if(arqAberta(pid))modalArquivos(pid);
  }
}
// a janela de arquivos deste projeto ainda está na tela (o campo de envio tem o id do projeto)
function arqAberta(pid){var q=$('#arq-in');return !!q&&q.dataset.p===pid}
function arqAbrirPc(el){
  cobrApi('POST','/api/arquivo/'+encodeURIComponent(el.dataset.id)+'/abrir',{}).then(function(r){
    if(r){toast('Abrindo no SketchUp…');return}
    // em outro computador: baixa o arquivo
    var a=document.createElement('a');a.href=window.arquivoUrl(el.dataset.id,el.dataset.nome,true);a.download=el.dataset.nome||'';document.body.appendChild(a);a.click();a.remove();
  });
}
async function arqDel(el){
  var pid=el.dataset.p,id=el.dataset.id,p=projById(pid);if(!p)return;
  var noPedido=aceiteDoArquivo(pid,id);
  if(noPedido){toast('Este arquivo está no pedido nº '+noPedido.n+' e não pode ser apagado.',true);modalArquivos(pid);return}
  if(!window.confirm('Remover este arquivo do projeto?'))return;
  await save(function(){return db.doc('projetos/'+pid).update({arquivos:(p.arquivos||[]).filter(function(a){return a.id!==id})})},'Arquivo removido.');
  cobrApi('DELETE','/api/arquivo/'+encodeURIComponent(id));
  modalArquivos(pid);
}
/* ----- projeto do Axiordos (.axarq) com versões: quadro em Arquivos do projeto (servidor: /api/axiordos) ----- */
var axArmado=null,axEnviando=false,axPendente=false;
function axDoc(pid){var L=S.axiordosProjetos||[];for(var i=0;i<L.length;i++)if(L[i].id===pid)return L[i];return null}
function axNomeArq(p){var n=Array.from(String(p.nome||'').replace(/[\\\/:*?"<>|\u0000-\u001f\u007f]/g,'').trim()).slice(0,80).join('').trim();return (n||'projeto')+'.axarq'}
function axData(iso){if(!iso)return '—';var d=new Date(iso);if(isNaN(d.getTime()))return '—';return pad(d.getDate())+'/'+pad(d.getMonth()+1)+'/'+d.getFullYear()+' às '+pad(d.getHours())+':'+pad(d.getMinutes())}
function axLinha(p,v,doc,titulo,botoes){
  var outro=doc.idProjeto&&v.idProjeto&&v.idProjeto!==doc.idProjeto?' · outro desenho':'';
  return '<div class="pl"><span class="pl-t"><b>'+titulo+'</b><span class="small muted">'+esc('Enviada em '+axData(v.enviadoEm)+(v.por?' por '+v.por:'')+' · '+tamTxt(v.tamanho||0)+outro)+'</span></span>'+botoes+'</div>';
}
function axBotoes(p,v,doc,usar,par){
  var nome=axNomeArq(p),h='<a class="btn sm" href="'+esc(window.arquivoUrl(v.id,nome,true))+'" download="'+esc(nome)+'" data-ax-baixar="'+esc(v.id)+'" data-p="'+esc(p.id)+'">Baixar</a>';
  if(usar&&S.canWrite)h+='<button class="btn sm" data-action="ax-usar" data-p="'+esc(p.id)+'" data-versao="'+esc(v.id)+'" data-atual="'+esc(doc.atual||'')+'" data-paralelas="'+esc(par.map(function(x){return x.id}).join(','))+'">Usar esta</button>';
  return h;
}
function axMiolo(p){
  var doc=axDoc(p.id)||{},vers=(Array.isArray(doc.versoes)?doc.versoes:[]).filter(function(v){return v&&typeof v==='object'});
  var atual=doc.atual?vers.find(function(v){return v.id===doc.atual}):null;
  var par=atual?vers.filter(function(v){return v!==atual&&v.paralela===true}):[];
  var outras=vers.filter(function(v){return v!==atual&&par.indexOf(v)<0}).reverse();
  var base=atual?doc.atual:'';
  var enviar=S.canWrite?'<label class="btn primary">'+(atual?'Enviar versão nova':'Enviar projeto do Axiordos')+'<input type="file" id="ax-in" hidden accept=".axarq" data-p="'+esc(p.id)+'" data-base="'+esc(base)+'"></label>':'';
  var h='<h3>Projeto do Axiordos</h3><div id="ax-med">'+medLinhaAx(p.id)+'</div>';h+=aceiteBannerDesenho(p,doc);
  if(!atual)return h+'<div class="sec-empty">Nenhum projeto do Axiordos guardado.</div>'+(enviar?'<div class="actions">'+enviar+'</div>':'');
  if(par.length)h+='<div class="banner warn">'+(par.length===1?'Duas versões ao mesmo tempo. Alguém enviou outra versão enquanto esta era editada.':'Há '+(par.length+1)+' versões ao mesmo tempo. Alguém enviou outras versões enquanto esta era editada.')+' Baixe, confira e escolha qual vale. As outras continuam guardadas.</div>';
  h+=axLinha(p,atual,doc,'Versão atual',axBotoes(p,atual,doc,par.length>0,par));
  par.forEach(function(v){h+=axLinha(p,v,doc,'Outra versão',axBotoes(p,v,doc,true,par))});
  if(enviar)h+='<div class="actions">'+enviar+'</div>';
  var copia=(S.axiordosProjetos||[]).find(function(d){return d&&d.id!==p.id&&doc.idProjeto&&d.idProjeto===doc.idProjeto&&projById(d.id)});
  if(copia)h+='<p class="hint">Este desenho parece cópia do projeto «'+esc(projById(copia.id).nome)+'».</p>';
  if(outras.length)h+='<details><summary>Versões guardadas ('+outras.length+')</summary>'+outras.map(function(v){return axLinha(p,v,doc,'Versão guardada',axBotoes(p,v,doc,true,par))}).join('')+'<p class="hint">Ficam as 10 últimas versões.</p></details>';
  return h+'<p class="hint">Baixe o arquivo e abra com dois cliques: ele abre no Axiordos. Depois de salvar, volte aqui e envie a versão nova.</p>';
}
function axQuadro(p){return '<div id="ax-quadro" data-p="'+esc(p.id)+'">'+axMiolo(p)+'</div>'}
function axAberta(pid){var q=$('#ax-quadro');return !!q&&q.dataset.p===pid}
// redesenha só o quadro (a janela de arquivos continua aberta); não mexe enquanto a pessoa escolhe ou envia um arquivo
function axRedesenha(){
  var q=$('#ax-quadro');if(!q)return;
  if(axArmado||axEnviando){axPendente=true;return}
  var p=projById(q.dataset.p);axPendente=false;if(!p)return;
  var det=q.querySelector('details'),aberto=!!(det&&det.open);
  q.innerHTML=axMiolo(p);
  var novo=q.querySelector('details');if(novo&&aberto)novo.open=true;
}
function axSolta(){axArmado=null;if(axPendente)axRedesenha()}
function axFim(){axEnviando=false;axSolta()}
function axGuarda(pid,doc){if(!doc)return;S.axiordosProjetos=(S.axiordosProjetos||[]).filter(function(d){return d.id!==pid}).concat([Object.assign({},doc,{id:pid})])}
// a base do envio é a última versão que esta pessoa baixou ou enviou (localStorage kl_ax_baixadas: {pid: [versões]}, da mais antiga para a mais nova); sem lista, a da tela
var AX_LS='kl_ax_baixadas',AX_MAX=200,AX_LISTA=15;
function axBaixadas(){try{var o=JSON.parse(localStorage.getItem(AX_LS)||'null');return o&&typeof o==='object'&&!Array.isArray(o)?o:{}}catch(e){return {}}}
// só lista de textos não vazia vale; formato antigo (um texto só) e outros valores são ignorados
function axLista(v){return Array.isArray(v)&&v.length>0&&v.every(function(x){return typeof x==='string'&&x!==''})?v:null}
function axListaDe(pid){var o=axBaixadas();return Object.prototype.hasOwnProperty.call(o,pid)?axLista(o[pid]):null}
// põe a versão no fim da lista deste projeto (vira a base); no máximo AX_LISTA por projeto e AX_MAX projetos
function axBaixou(pid,versao){
  if(!pid||!versao)return;
  try{var o=axBaixadas(),l=(axListaDe(pid)||[]).filter(function(x){return x!==versao});l.push(versao);delete o[pid];o[pid]=l.slice(-AX_LISTA);var ks=Object.keys(o);while(ks.length>AX_MAX)delete o[ks.shift()];localStorage.setItem(AX_LS,JSON.stringify(o))}catch(e){}
}
// "Usar esta": se a versão já está na lista deste projeto, vai para o fim; se não está, a lista não muda (a pessoa pode ter editado outra, e o choque tem de aparecer)
function axUsou(pid,versao){var l=axListaDe(pid);if(l&&l.indexOf(versao)>=0)axBaixou(pid,versao)}
function axBaseDe(pid,base){var l=axListaDe(pid);return l?l[l.length-1]:(base||'')}
document.addEventListener('click',function(e){
  var a=e.target&&e.target.closest?e.target.closest('a[data-ax-baixar]'):null;if(a)axBaixou(a.dataset.p,a.dataset.axBaixar);
});
// o clique no campo arma o envio, com a base de quando a pessoa clicou; change e cancel ficam no próprio campo
document.addEventListener('click',function(e){
  var t=e.target;if(!t||t.id!=='ax-in')return;
  if(axEnviando){e.preventDefault();toast('Espere o envio terminar.',true);return}
  axArma(t);
});
function axArma(t){
  axArmado={base:axBaseDe(t.dataset.p,t.dataset.base)};
  t.removeEventListener('change',axMudou);t.addEventListener('change',axMudou,{once:true});
  t.removeEventListener('cancel',axCancelou);t.addEventListener('cancel',axCancelou,{once:true});
}
function axMudou(e){var t=e.currentTarget;t.removeEventListener('cancel',axCancelou);axEscolheu(t)}
function axCancelou(e){var t=e.currentTarget;t.removeEventListener('change',axMudou);axSolta()}
function axEscolheu(t){
  var arq=t.files&&t.files[0],pid=t.dataset.p,base=axArmado?axArmado.base:axBaseDe(pid,t.dataset.base);
  t.value='';
  if(axEnviando){toast('Espere o envio terminar.',true);axSolta();return}
  if(!arq||!pid){axSolta();return}
  if(!/\.axarq$/i.test(arq.name)){toast('Escolha o arquivo do Axiordos (termina em .axarq).',true);axSolta();return}
  axSolta();
  axEnvia(pid,base,arq,false);
}
function axEnvia(pid,base,arq,substituir){
  axEnviando=true;
  toast('Enviando «'+arq.name+'»…',true);
  return window.KlNet.enviarAxiordos(arq,pid,base,substituir).then(function(r){
    if(r.status===200&&r.json){
      axGuarda(pid,r.json.projeto);axFim();
      var s=r.json.situacao,v=r.json.versao;
      // ja_guardada só vira base se for a versão atual: reenviar um arquivo antigo por engano não muda a base
      if(v&&(s!=='ja_guardada'||v===(r.json.projeto||{}).atual))axBaixou(pid,v);
      if(axAberta(pid))modalArquivos(pid);
      window.KlNet.agora();
      toast(s==='conflito'?'Outra versão chegou antes. As duas ficaram guardadas: escolha qual vale.':s==='ja_guardada'?'Este arquivo já estava guardado. Nada mudou.':'Versão guardada.',s==='conflito');
      return;
    }
    axFim();
    if(r.status===409&&r.json&&r.json.erro==='outro_projeto'){
      if(window.confirm('Este é outro desenho. Substituir o desenho deste projeto? As versões anteriores continuam guardadas.'))return axEnvia(pid,base,arq,true);
      toast('Nada foi guardado.');return;
    }
    toast(r.status===413?'O arquivo passa do limite de 400 MB.':(r.json&&r.json.mensagem)||'Não foi possível enviar o projeto do Axiordos.',true);
  },function(){axFim();toast('Sem conexão com o servidor. O arquivo não foi enviado.',true)});
}
function axUsar(el){
  var pid=el.dataset.p;
  if(!window.confirm('Usar esta versão? As outras ficam em Versões guardadas (as 10 últimas).'))return;
  el.disabled=true;
  window.KlNet.api('POST','/api/axiordos/escolher',{projetoId:pid,versao:el.dataset.versao,atualVista:el.dataset.atual||'',paralelasVistas:(el.dataset.paralelas||'').split(',').filter(Boolean)}).then(function(r){
    if(r.status===200&&r.json){axUsou(pid,el.dataset.versao);axGuarda(pid,r.json.projeto);if(axAberta(pid))modalArquivos(pid);toast('Pronto: esta é a versão atual.');return}
    if(el.isConnected)el.disabled=false;
    if(r.status===409&&r.json&&r.json.erro==='mudou'){toast(r.json.mensagem||'As versões mudaram. Confira de novo.',true);window.KlNet.agora();return}
    toast((r.json&&r.json.mensagem)||'Não foi possível escolher esta versão.',true);
  },function(){if(el.isConnected)el.disabled=false;toast('Sem conexão com o servidor. Tente de novo quando a internet voltar.',true)});
}
