// ---------- fotos da medição (contrato M3b; correções das fotos, pontos 1 a 15) ----------
// Tirar ou escolher: o cômodo aberto no toque fica em S.medFotoAlvo e a foto vai para ele, mesmo que a pessoa troque de
// cômodo enquanto a foto sobe. As entradas de arquivo (#med-cam, #med-add) ficam fora da ficha: o redesenho não as fecha.
// Uma remessa por vez (medFotoFila). A marca kl_med_foto (só a hora) diz que a câmera ou a galeria estava aberta.
var medFotoFila=Promise.resolve();
var MED_MARCA_FOTO='kl_med_foto';
var medMarcaIni=0; // marca lida no início da tela; o aviso sai com as medições (correções 3, A5)
function medMarcaFoto(ligar){try{if(ligar)localStorage.setItem(MED_MARCA_FOTO,String(Date.now()));else localStorage.removeItem(MED_MARCA_FOTO)}catch(e){}}
// a marca só sai quando nenhuma foto está em preparo e a câmera ou a galeria já não estão abertas (correções 3, A1)
function medMarcaSolta(){if(!S.medFotosPreparo&&!S.medFotoAberta)medMarcaFoto(false)}
function medLista(t){return t==='altura'?'alt':t==='foto'?'fotos':t}
function medSugestoesFoto(c){
  var letras=c.forma==='outra'?medLetras(c):['A','B','C','D'],out=[{texto:'Vista geral'}];
  letras.forEach(function(l){out.push({texto:'Parede '+l,parede:l})});
  ['Ponto de água','Tomadas','Quadro de luz','Janela','Porta'].forEach(function(t){out.push({texto:t})});
  return out;
}
function medFotoErrosDo(cid){return (S.medFotoErros&&S.medFotoErros[cid])||[]}
function medFotosBloco(c){
  var pode=S.canWrite,vivas=medIdsDo(c,'foto'),ids=medLinhas('foto').filter(function(id){return vivas.indexOf(id)>=0}),n=vivas.length,erros=medFotoErrosDo(c.id);
  var h='<p class="med-sub small muted">Fotografe as paredes e os pontos, não as pessoas nem documentos.</p>';
  if(erros.length)h+='<div class="med-aviso" role="alert"><span>'+esc(erros.join(' '))+'</span> <button class="btn sm" type="button" data-action="med-foto-ciente" data-cid="'+esc(c.id)+'">Entendi</button></div>';
  if(pode&&S.assets&&n<MED_LIMITE_FOTOS&&medItensVivos(c)<MED_LIMITE_ITENS)h+='<div class="card-actions"><button class="btn primary" type="button" data-action="med-foto-cam">Tirar foto</button><button class="btn primary" type="button" data-action="med-foto-add">Escolher fotos</button></div>';
  if(n>=MED_LIMITE_FOTOS)h+='<p class="hint">Este cômodo chegou a 40 fotos. Crie outro cômodo para continuar.</p>';
  return h+'<div class="med-fotos">'+ids.map(function(id,i){return medFotoHTML(c,id,i+1)}).join('')+'</div>';
}
// a legenda é um campo de texto (gravado ao sair, como os outros). O select de sugestões fica desenhado; some quando a legenda tem texto que não é sugestão (medFotoSelMostra).
function medFotoHTML(c,id,n){
  var it=c[id],nome='Foto '+n,leg=String(it.legenda==null?'':it.legenda).trim(),sugs=medSugestoesFoto(c);
  var mostra=S.canWrite;
  var sel=mostra?'<select class="med-sug-sel"'+(leg&&!sugs.some(function(s){return s.texto===leg})?' hidden':'')+' data-foto-item="'+esc(id)+'" aria-label="Sugestões de legenda da '+esc(nome)+'"><option value="">Sugestões…</option>'+sugs.map(function(s){return '<option value="'+esc(s.texto)+'"'+(s.parede?' data-parede="'+esc(s.parede)+'"':'')+'>'+esc(s.texto)+'</option>'}).join('')+'</select>':'';
  return '<div class="med-foto-cartao"><button class="med-foto-ver" type="button" data-action="med-foto-ver" data-item="'+esc(id)+'" aria-label="Ampliar '+esc(nome)+'"><img data-med-foto="'+esc(id)+'" alt="'+esc(nome)+'" loading="lazy" decoding="async" src="'+esc(blobUrl(it.foto))+'"></button>'+
    '<p class="med-foto-aviso small muted" role="status"></p>'+
    medCampo(id,'legenda','texto','Legenda',{t:'foto',max:200,nome:nome})+sel+
    (S.canWrite?'<div class="med-acoes"><button class="btn sm" type="button" data-action="med-foto-remover" data-item="'+esc(id)+'">Remover</button></div>':'')+'</div>';
}
function medFotoAbre(idEl){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null;
  if(!c){toast('Entre de novo para continuar.');return}
  if(!S.canWrite||!db||!S.assets)return;
  if(medIdsDo(c,'foto').length>=MED_LIMITE_FOTOS){toast('Este cômodo chegou a 40 fotos. Crie outro cômodo para continuar.');return}
  if(medItensVivos(c)>=MED_LIMITE_ITENS){toast('Este cômodo chegou a 200 itens. Crie outro cômodo para continuar.');return}
  S.medFotoAlvo={projetoId:m.projetoId,comodoId:m.comodoId};
  S.medFotoAberta=true;
  medMarcaFoto(true); // antes do click: se a tela recarregar com a câmera ou a galeria abertas, o init avisa
  var el=document.getElementById(idEl);if(el)el.click();
}
// quanto ainda cabe no cômodo (fotos e itens vivos); sem cópia do cômodo, conta como vazio
function medCabe(cid){
  var c=medComodo(cid)||{},f=Math.max(0,MED_LIMITE_FOTOS-medIdsDo(c,'foto').length),i=Math.max(0,MED_LIMITE_ITENS-medItensVivos(c));
  return f<=i?{n:f,motivo:'fotos'}:{n:i,motivo:'itens'};
}
function medMsgLimite(motivo,ficam){
  var q=motivo==='fotos'?'Este cômodo chegou a 40 fotos.':'Este cômodo chegou a 200 itens.';
  return q+' '+(ficam===1?'1 foto ficou':ficam+' fotos ficaram')+' de fora.';
}
// cômodo sumido: excluído na cópia, ou fora dela com a lista do servidor já chegada e sem gravação pendente dele
function medFotoSumiu(cid){
  var c=medComodo(cid);
  if(c)return c.excluido===true;
  var pend=!!(window.KlNet&&KlNet.pendente&&KlNet.pendente('medicoes',cid));
  return S.lida.medicoes===true&&!pend;
}
// apagar o arquivo de uma foto que não entrou: sem barulho se falhar
function medApagaFotoSilencioso(id){try{Promise.resolve(S.assets.delete(id)).catch(function(){})}catch(e){}}
function medFotoChange(e){
  S.medFotoAberta=false;
  var inp=e.target,lista=Array.prototype.slice.call(inp.files||[]),alvo=S.medFotoAlvo;
  inp.value='';
  if(!lista.length){medMarcaSolta();return}
  if(!alvo){medMarcaSolta();toast('Não consegui guardar a foto. Abra o cômodo e tente de novo.');return}
  if(!S.canWrite||!db||!S.assets){medMarcaSolta();toast('Entre de novo para continuar.');return}
  var cid=alvo.comodoId;
  S.medFotosPreparo=(S.medFotosPreparo||0)+1;
  medMarcaFoto(true); // com fotos na remessa, a marca vale até o fim dela (correções 3, A1)
  medFaixaSelo();
  // o prazo só libera a fila: a remessa que demora segue e nunca descarta foto (correções 3, A3)
  var rodar=function(){return Promise.race([medFotoRemessa(cid,lista),new Promise(function(r){setTimeout(r,window.KL_MED_PRAZO||60000+20000*lista.length)})])};
  medFotoFila=medFotoFila.then(rodar,rodar);
}
// envia uma remessa, foto por foto, na ordem; a que falha não impede as outras (cada uma tem o seu aviso)
async function medFotoRemessa(cid,lista){
  var total=lista.length,erros=[],feitas=0,tmps=0,k=0,sumiu=false,limite='';
  try{
    for(k=0;k<total;k++){
      var n=k+1,r=null;
      if(medFotoSumiu(cid)){sumiu=true;break}
      var cab=medCabe(cid);
      if(cab.n<=0){limite=cab.motivo;break}
      try{
        toast('Enviando foto '+n+' de '+total+'…',true);
        var blob=await prepararFoto(lista[k]);
        if(!blob||!blob.type){var semTipo=new Error('formato');semTipo.code='unsupported_type';throw semTipo}
        r=await S.assets.upload(blob,{primeiroNoAparelho:true});
        // conferência e gravação juntas, sem await entre elas: o cômodo pode ter sumido ou o limite ter mudado enquanto a foto subia
        var sumido=medFotoSumiu(cid),cab2=medCabe(cid);
        if(sumido||cab2.n<=0){medApagaFotoSilencioso(r.id);if(sumido)sumiu=true;else limite=cab2.motivo;break}
        var atual=medComodo(cid)||{},item=medNovoId(atual),obj={};
        obj[item]={t:'foto',foto:r.id,legenda:null,revVista:0};
        await db.collection('medicoes').doc(cid).update(obj); // false aqui não é falha: a foto já está na fila
        // gravada: daqui em diante o id fica à parte, e nada do redesenho pode apagar a foto (correções 3, A4)
        var fid=String(r.id);r=null;
        feitas++;
        if(fid.indexOf('tmp-')===0)tmps++;
        try{if(S.med&&S.med.comodoId===cid){S.med.sujo=true;S.med.irFoto=true;medEstrutura(false)}}catch(e){}
      }catch(err){
        if(r&&r.id)medApagaFotoSilencioso(r.id); // a gravação do item falhou: o arquivo sai
        erros.push('Foto '+n+' de '+total+': '+(err&&err.code?erroFoto(err):((err&&err.message)||'Não foi possível enviar a foto. Tente de novo.')));
      }
    }
  }finally{
    S.medFotosPreparo--;
    medMarcaSolta();
    medFaixaSelo();
  }
  var nome=(medComodo(cid)||{}).nome||'Cômodo',aqui=!!S.med&&S.med.comodoId===cid,avisos=erros.slice();
  // a remessa seguinte trocaria este aviso na tela: ele fica guardado até a última remessa (correções 4, A3)
  if(sumiu&&S.medFotosPreparo)S.medFotoResto=(S.medFotoResto?S.medFotoResto+' ':'')+nome+': O cômodo foi excluído; a foto não foi guardada.';
  var resto=S.medFotosPreparo?'':(S.medFotoResto||'');
  if(!S.medFotosPreparo)S.medFotoResto='';
  if(limite)avisos.push(medMsgLimite(limite,total-k));
  // um texto só: o que foi guardado e o aviso do cômodo excluído (o segundo toast apagava o primeiro, ponto 9)
  var txtOk=feitas?(tmps?(feitas===1?'Foto guardada neste aparelho. Ela sobe assim que houver internet.':feitas+' fotos guardadas neste aparelho. Elas sobem assim que houver internet.'):(feitas===1?'Foto salva.':feitas+' fotos salvas.')):'',
    txtSumiu=sumiu?'O cômodo foi excluído; a foto não foi guardada.':'';
  var partes=[txtOk,txtSumiu,resto].filter(Boolean);
  if(avisos.length){
    S.medFotoErros=S.medFotoErros||{};
    S.medFotoErros[cid]=medFotoErrosDo(cid).concat(avisos);
    if(aqui){S.med.sujo=true;medEstrutura(false)}
    partes.push((aqui?'':nome+': ')+avisos.join(' '));
  }
  // um toast só para a remessa inteira: o de "Enviando…" sai aqui mesmo quando uma foto falhou (correções 3, A2)
  if(partes.length)toast(partes.join(' '),sumiu||!!resto||(avisos.length>0&&!aqui));
}
function medFotoCiente(el){var cid=el.dataset.cid;if(S.medFotoErros&&cid)delete S.medFotoErros[cid];medEstrutura(true)}
// revVista da legenda: o data-rev do campo no momento em que o select recebe o primeiro toque ou o foco
function medFotoSelRev(s){
  if(s.dataset.rev!==undefined)return;
  var inp=document.getElementById('med-'+s.dataset.fotoItem+'-legenda');
  s.dataset.rev=inp&&inp.dataset.rev!==undefined?String(Number(inp.dataset.rev)||0):'0';
}
// select de sugestões: aparece quando a legenda está vazia ou é uma sugestão; some quando a pessoa digitou outro texto. Com o select em foco, não mexe (correções 3, B1)
function medFotoSelMostra(inp){
  var cartao=inp&&inp.closest?inp.closest('.med-foto-cartao'):null,sel=cartao?cartao.querySelector('select[data-foto-item]'):null;
  if(!sel||sel===document.activeElement)return;
  var t=String(inp.value==null?'':inp.value).trim(),ok=!t||Array.prototype.some.call(sel.options,function(o){return o.value===t});
  sel.hidden=!ok;
}
function medEhSelFoto(t){return !!t&&t.tagName==='SELECT'&&!!t.dataset&&t.dataset.fotoItem!==undefined}
// legenda por seleção, uma gravação só: "Parede X" grava a letra; as outras sugestões gravam parede:null. Valor vazio é ignorado.
function medFotoSugestao(s){
  var texto=String(s.value||''),item=s.dataset.fotoItem;
  if(!texto)return;
  var opt=s.options[s.selectedIndex],parede=opt&&opt.dataset.parede?opt.dataset.parede:null;
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,it=c&&item?c[item]:null;
  var rev=s.dataset.rev!==undefined?(Number(s.dataset.rev)||0):medRevDe(it); // lido antes do blur: o focusout apaga o data-rev (correções 3, B2)
  s.value='';s.blur();
  delete s.dataset.rev;
  if(!c||!S.canWrite||!db||!it||typeof it!=='object'||it.t!=='foto'||it.apagado===true)return;
  var cid=m.comodoId,k=item+'.legenda',inp=document.getElementById('med-'+item+'-legenda');
  var upd={t:'foto',revVista:rev,legenda:texto,parede:parede};
  delete m.rasc[k];
  if(inp){inp.value=texto;inp.dataset.ini=texto;var cc=inp.closest('.med-campo');if(cc)medSetTxt(cc,'.med-erro','')}
  var obj={};obj[item]=upd;
  save(function(){return db.collection('medicoes').doc(cid).update(obj)}).then(function(ok){
    if(!ok){if(S.med===m&&m.comodoId===cid){m.rasc[k]={texto:texto,ini:'',rev:rev,msg:'Não foi possível salvar. Tente de novo.',nome:'Foto'};if(inp)medCampoAtualiza(inp)}else toast('A legenda "'+texto+'" não foi gravada.',true)}
  });
  if(medToque)medSolta();
}
// remover: dois toques. Grava primeiro (o item sai da cópia) e redesenha, como em medRemove; na falha só redesenha. Só depois pede a remoção do arquivo.
function medFotoRemove(el){
  var m=S.med,item=el.dataset.item,c=m&&m.comodoId?medComodo(m.comodoId):null,it=c&&item?c[item]:null;
  if(!m||!c||!S.canWrite||!it||typeof it!=='object'||it.t!=='foto'||it.apagado===true)return;
  if(!db){toast('Armazenamento indisponível nesta visualização.');return}
  if(!el.hasAttribute('data-armed')){
    el.setAttribute('data-armed','1');el.textContent='Remover?';
    setTimeout(function(){if(el.isConnected&&el.hasAttribute('data-armed')){el.removeAttribute('data-armed');el.textContent='Remover'}},4000);
    return;
  }
  var foto=String(it.foto||''),cid=m.comodoId,obj={};
  obj[item]={t:'foto',apagado:true};
  delete m.rasc[item+'.legenda'];
  var pr=save(function(){return db.collection('medicoes').doc(cid).update(obj)});
  medEstrutura(true);
  pr.then(function(ok){
    if(!ok){if(S.med===m&&m.comodoId===cid){m.sujo=true;medEstrutura(false)}else toast('A foto não foi removida. Tente de novo.',true);return}
    if(foto)Promise.resolve().then(function(){return S.assets.delete(foto)}).catch(function(){toast('A foto saiu da medição, mas o arquivo não foi apagado. Tente de novo mais tarde.')});
  });
}
// tocar na foto: ampliada numa janela própria, só com Fechar; se não abrir, diz o motivo
function medFotoAmplia(item){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,it=c&&item?c[item]:null;
  if(!it||typeof it!=='object'||it.t!=='foto'||it.apagado===true)return;
  var legenda=String(it.legenda||'').trim();
  openModal('<div class="lightbox"><h2>'+esc(c.nome||'Cômodo')+'</h2><img id="med-foto-grande" alt="Foto de '+esc(c.nome||'cômodo')+'" src="'+esc(blobUrl(it.foto))+'">'+
    (legenda?'<div class="small">'+esc(legenda)+'</div>':'')+
    '<p id="med-foto-msg" class="hint" role="status"></p>'+
    '<div class="actions"><span class="sp"></span><button type="button" class="btn primary" data-action="close-modal">Fechar</button></div></div>');
  var im=document.getElementById('med-foto-grande');
  if(im)im.addEventListener('error',function(){im.classList.add('med-foto-falhou');var p=document.getElementById('med-foto-msg');if(p)p.textContent=window.KlNet&&KlNet.online&&!KlNet.online()?'Sem internet para mostrar esta foto.':'Não consegui abrir esta foto.'});
}
// o nome provisório (tmp-) troca quando a foto sobe: só o src muda, a linha e a assinatura são as mesmas
function medFotosAtualiza(){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null;if(!c)return;
  document.querySelectorAll('#ficha-med img[data-med-foto]').forEach(function(im){
    var it=c[im.dataset.medFoto],u=it&&typeof it==='object'&&it.foto?blobUrl(it.foto):'';
    if(u&&im.getAttribute('src')!==u){im.classList.remove('med-foto-falhou');im.setAttribute('src',u)}
  });
}
// foto que não abriu tenta de novo quando a conexão volta (a da ficha e a da janela ampliada)
function medTentaFotos(){
  document.querySelectorAll('#ficha-med img.med-foto-falhou,#med-vista img.med-foto-falhou,#med-foto-grande.med-foto-falhou').forEach(function(im){
    var s=im.getAttribute('src');im.classList.remove('med-foto-falhou');
    var cartao=im.closest('.med-foto-cartao'),av=cartao&&cartao.querySelector('.med-foto-aviso');if(av)av.textContent='';
    var pm=document.getElementById('med-foto-msg');if(im.id==='med-foto-grande'&&pm)pm.textContent='';
    if(s){im.removeAttribute('src');im.setAttribute('src',s)}
  });
}
document.addEventListener('error',function(e){
  var t=e.target;
  if(t&&t.tagName==='IMG'&&t.dataset&&t.dataset.medFoto){
    t.classList.add('med-foto-falhou');
    var cartao=t.closest('.med-foto-cartao'),av=cartao&&cartao.querySelector('.med-foto-aviso');
    if(av)av.textContent=window.KlNet&&KlNet.online&&!KlNet.online()?'Sem internet para mostrar.':'Não consegui abrir.';
  }
},true);
// foto que carrega de novo (depois de um erro) some o aviso dela (correções 3, C2)
document.addEventListener('load',function(e){
  var t=e.target;
  if(t&&t.tagName==='IMG'&&t.dataset&&t.dataset.medFoto){
    t.classList.remove('med-foto-falhou');
    var cartao=t.closest('.med-foto-cartao'),av=cartao&&cartao.querySelector('.med-foto-aviso');if(av)av.textContent='';
  }
},true);
document.addEventListener('pointerdown',function(e){if(medEhSelFoto(e.target))medFotoSelRev(e.target)},true);
document.addEventListener('focusin',function(e){if(medEhSelFoto(e.target))medFotoSelRev(e.target)});
document.addEventListener('change',function(e){if(medEhSelFoto(e.target))medFotoSugestao(e.target)});
// escolha (select de parede, do obstáculo): grava no change, não no focusout; o toque na ficha se solta depois (contrato M4a, ponto 3)
document.addEventListener('change',function(e){var el=e.target;if(el&&el.tagName==='SELECT'&&el.dataset&&el.dataset.item&&el.closest&&el.closest('#ficha-med')){
  // primeira escolha do tipo do ponto: o ponto nasce, a ficha mostra os campos e o foco volta ao mesmo select, não a Parede (contrato M4a, ajustes, ponto 6)
  var primeira=el.dataset.campo==='tipo'&&el.dataset.t==='ponto'&&!medTipoDe(el.dataset.item)&&el.value!=='';
  // B6: a escolha da parede no cartão da frente troca o desenho; o foco volta ao mesmo select, ou à aba ativa se ele sumiu
  var frenteCartao=el.dataset.campo==='parede'&&!!el.closest('#med-frente-cartao');
  medGravaCampo(el);
  if(frenteCartao&&S.med&&medComodo(S.med.comodoId)&&!medSemCopia()){
    medEstrutura(true);
    var fz=document.getElementById(el.id),foco=fz&&fz.closest('#med-frente-cartao')?fz:document.querySelector('#med-frente .med-aba[aria-pressed="true"]');
    if(foco&&foco.focus)foco.focus({preventScroll:true});
  }
  if(primeira&&S.med&&medComodo(S.med.comodoId)&&!medSemCopia()){medEstrutura(true);var fp=document.getElementById(el.id);if(fp)fp.focus()}
  if(medToque)medSolta()}});
window.addEventListener('kl-conexao',medTentaFotos);
document.getElementById('med-add').addEventListener('change',medFotoChange);
document.getElementById('med-cam').addEventListener('change',medFotoChange);
// cancelar a câmera ou a galeria apaga a marca (ponto 1)
['med-add','med-cam'].forEach(function(id){document.getElementById(id).addEventListener('cancel',function(){S.medFotoAberta=false;medMarcaSolta()})});
