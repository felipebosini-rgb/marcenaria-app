// ---------- conferência da medição (contrato M5, E2a: pontos 1 a 7) ----------
// selo e frase de quem conferiu; sem histórico, "Ninguém conferiu ainda."
function medSeloDet(c){
  var h=Array.isArray(c.historico)?c.historico:[],ult=h.length?h[h.length-1]:null,mot=medMotivoTxt;
  if(window.KlNet&&KlNet.pendente&&KlNet.pendente('medicoes',c.id))return 'Há medidas deste aparelho esperando subir.';
  if(c.estado==='conferida'&&c.conferencia)return 'Conferida por '+(c.conferencia.por||'—')+' em '+custoQuandoTxt(c.conferencia.em)+'.';
  if(ult&&ult.o==='voltou')return 'Voltou para não conferida em '+custoQuandoTxt(ult.em)+mot(ult);
  if(ult&&ult.o==='desfez')return 'A conferência foi desfeita por '+(ult.por||'—')+' em '+custoQuandoTxt(ult.em)+mot(ult);
  return 'Ninguém conferiu ainda.';
}
// o que impede conferir agora, na ordem do contrato; '' quando pode
function medNaoPode(c){
  if(!(window.KlNet&&KlNet.online&&KlNet.online()))return 'Para conferir é preciso internet.';
  if(medRascs().length)return 'Há medida por salvar. Corrija ou apague antes.';
  if((window.KlNet&&KlNet.pendente&&KlNet.pendente('medicoes',c.id))||!Number.isInteger(c.v))return 'Espere as medidas subirem para conferir.';
  return '';
}
// faltas, com a mesma regra do servidor (conferir): uma altura e as paredes; '' quando não falta nada
function medFaltas(c){
  var f=[],tem=function(k){var x=c[k];return !!x&&typeof x==='object'&&!x.apagado&&typeof x.comp==='number'};
  if(!medIdsDo(c,'altura').some(function(id){return typeof c[id].comp==='number'}))f.push('pelo menos uma altura');
  if(c.paredes==='ficha'){
    if(c.forma==='quatro'){var falta=['A','B','C','D'].filter(function(L){return !tem('i_parede_'+L.toLowerCase())});if(falta.length)f.push('as paredes '+falta.join(', '))}
    else if(!['A','B','C','D','E','F','G','H'].some(function(L){return tem('i_parede_'+L.toLowerCase())}))f.push('pelo menos uma parede');
  }
  return f.length?'Falta medir: '+f.join('; ')+'.':'';
}
// as contas que pedem ressalva escrita, na ordem da tela: {conta, texto}; conflito usa o texto de medConfConflito
function medExigidos(c){
  var r=medContas(c.paredes?c:Object.assign({},c,{paredes:'ficha'}),S.cfg?S.cfg.medicaoTolerancia:undefined),out=[],vistos={};
  r.avisos.forEach(function(a){
    if(!a.exigeRessalva||vistos[a.conta])return;
    vistos[a.conta]=true;
    var k,lst;
    if(a.conta.indexOf('conflito:')===0){
      k=a.conta.slice(9);lst=medConfConflito(c,k);
      out.push({conta:a.conta,texto:lst.length?lst.map(function(x){return x.txt}).join(' '):medConfTitulo(c,k)+': valores diferentes de dois celulares.'});
    }
    else if(a.conta.indexOf('trechos:')===0){k=a.conta.slice(8);out.push({conta:a.conta,texto:medConfTitulo(c,k)+': '+a.texto})}
    else out.push({conta:a.conta,texto:a.texto});
  });
  return out;
}
// seção "Medição conferida" da ficha: selo, quem conferiu, ressalvas e o botão (sem desfazer: E2b)
// frase do motivo: ": texto." (o ponto não se repete quando o motivo já termina com ponto)
function medMotivoTxt(x){var t=x&&x.motivo?String(x.motivo).trim():'';if(t&&x.o==='voltou'&&x.por&&!/\bmudou\b/.test(t))t=x.por+' mudou '+t;return t?': '+(/[.!?]$/.test(t)?t:t+'.'):'.'}
// uma linha do histórico da ficha (contrato M5, E2b, ponto 1)
function medLinhaHist(x){
  var q=x&&x.por?x.por:'—',t=custoQuandoTxt(x.em);
  if(x.o==='conferiu')return 'Conferida por '+q+' em '+t+'.';
  if(x.o==='voltou')return 'Voltou para não conferida em '+t+medMotivoTxt(x);
  if(x.o==='desfez')return 'Desfeita por '+q+' em '+t+medMotivoTxt(x);
  return t+'.';
}
// seção "Medição conferida": selo, quem conferiu, ressalvas, o botão (conferir ou desfazer) e o histórico (contrato M5, E2a e E2b)
function medConferirHTML(c){
  var sl=medSelo(c),rs=c.conferencia&&Array.isArray(c.conferencia.ressalvas)?c.conferencia.ressalvas:[],h='<p><span class="badge '+sl.cls+'">'+esc(sl.txt)+'</span> <span class="small">'+esc(medSeloDet(c))+'</span></p>';
  rs.forEach(function(r){h+='<p class="small">'+esc(medRessalvaTxt(c,r))+'</p>'});
  if(S.canWrite&&S.med){
    var motivo=medNaoPode(c);
    if(c.estado!=='conferida')h+='<button class="btn primary" type="button" data-action="med-conferir"'+(motivo?' disabled':'')+'>Marcar como conferida</button>';
    else h+='<button class="btn" type="button" data-action="med-desfazer"'+(motivo?' disabled':'')+'>Desfazer a conferência</button>';
    if(motivo)h+='<p class="small muted">'+esc(motivo)+'</p>';
  }
  var hist=Array.isArray(c.historico)?c.historico.slice().reverse():[];
  if(hist.length)h+='<details class="med-hist"><summary>Histórico ('+hist.length+')</summary>'+hist.map(function(x){return '<p class="small">'+esc(medLinhaHist(x))+'</p>'}).join('')+'</details>';
  return h;
}
// conteúdo da janela: "Marcar como conferida" (conferir) ou "Desfazer a conferência" (desfazer); as caixas têm id e medConfListaAtualiza refaz só o que mudou (contrato M5, E2a e E2b)
// dica da janela: o que fazer com os avisos que pedem ressalva
function medConfDica(cf){
  if(!cf.exigidos.length)return '';
  var conf=cf.exigidos.some(function(x){return x.conta.indexOf('conflito:')===0});
  return conf?'Volte à ficha e escolha o valor, ou escreva a ressalva.':'Escreva a ressalva, com pelo menos 10 letras.';
}
// o que a janela pede: se mudar, a lista de avisos ou a falta mudou
function medSigConf(c){return JSON.stringify(medExigidos(c))+'|'+medFaltas(c)}
// guarda o que a pessoa já escreveu nas caixas, antes de a janela mudar
// o texto escrito na janela de conferir ou desfazer fica na sessão (kl_med_ress); volta se a sessão cair e a pessoa entrar de novo (contrato M5, correção D1, item 7)
function medGuardaRess(){
  var cf=S.medConf;if(!cf)return;
  try{sessionStorage.setItem('kl_med_ress',JSON.stringify({cid:cf.cid,tipo:cf.tipo,textos:cf.textos,em:Date.now(),usuario:S.usuario||''}))}catch(e){}
}
// com cid e tipo, só apaga a ressalva da janela que está fechando; sem eles, apaga sempre (JSON estragado também apaga)
function medApagaRess(cid,tipo){
  try{
    if(cid!==undefined){
      var r=null;try{r=JSON.parse(sessionStorage.getItem('kl_med_ress')||'null')}catch(e){r=null}
      if(r&&typeof r==='object'&&(r.cid!==cid||r.tipo!==tipo||(r.usuario||'')!==(S.usuario||'')))return;
    }
    sessionStorage.removeItem('kl_med_ress');
  }catch(e){}
}
// o texto guardado, se é do mesmo cômodo e tipo de janela, tem menos de 30 minutos e tem algum texto; senão null
function medRessGuardada(cid,tipo){
  var r=null;try{r=JSON.parse(sessionStorage.getItem('kl_med_ress')||'null')}catch(e){r=null}
  if(!r||typeof r!=='object'||r.cid!==cid||r.tipo!==tipo||typeof r.em!=='number'||Date.now()-r.em>=1800000||!r.textos||typeof r.textos!=='object')return null;
  // a ressalva é de quem a escreveu: outra pessoa nesta aba não a vê; na nuvem, sem usuário conhecido, também não
  if((r.usuario||'')!==(S.usuario||'')||(window.KL_NUVEM&&!S.usuario))return null;
  var algum=Object.keys(r.textos).some(function(k){return typeof r.textos[k]==='string'&&r.textos[k].trim()!==''});
  return algum?r.textos:null;
}
document.addEventListener('input',function(e){var f=e.target&&e.target.closest?e.target.closest('#med-conf-form'):null;if(f&&S.medConf){medGuardaTextos();medGuardaRess()}});
function medGuardaTextos(){
  var cf=S.medConf;if(!cf)return;
  Array.prototype.forEach.call(document.querySelectorAll('#med-conf-form textarea'),function(t){var k=t.dataset.conta||(t.name==='motivo'?'motivo':'');if(k)cf.textos[k]=t.value});
}
function medConfModalHTML(){
  var cf=S.medConf,c=medComodo(cf.cid),nome=c?c.nome:'Cômodo',fal=c?medFaltas(c):'';
  var msg='<div id="med-conf-msg" class="med-erro" role="alert"'+(cf.msg?'':' style="display:none"')+'>'+esc(cf.msg||'')+'</div>';
  if(cf.tipo==='apagar')return medApagarHTML(cf);
  if(cf.tipo==='desfazer')return '<form data-form="med-desfazer" data-id="'+esc(cf.cid)+'" id="med-conf-form" novalidate><h2>Desfazer a conferência: '+esc(nome)+'</h2><p class="lead">A medição volta para não conferida. O motivo fica no histórico.</p>'+msg+'<label class="med-ressalva"><span>Por que desfazer?</span><textarea name="motivo" maxlength="200" rows="3">'+esc(cf.textos.motivo||'')+'</textarea></label><div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Desfazer a conferência</button></div></form>';
  if(fal)return '<h2>Marcar como conferida: '+esc(nome)+'</h2><p class="lead">'+esc(fal)+'</p><div class="actions"><span class="sp"></span><button type="button" class="btn primary" data-action="close-modal">Fechar</button></div>';
  var h='<form data-form="med-conferir" data-id="'+esc(cf.cid)+'" id="med-conf-form" novalidate><h2>Marcar como conferida: '+esc(nome)+'</h2><p class="lead">Confira no local, com as paredes acabadas. O seu nome fica registrado.</p>'+msg+medMudouHTML(cf)+'<div id="med-conf-contas">';
  cf.exigidos.forEach(function(x){h+='<label class="med-ressalva"><span>'+esc(x.texto)+'</span><textarea data-conta="'+esc(x.conta)+'" maxlength="500" rows="3">'+esc(cf.textos[x.conta]||'')+'</textarea></label>'});
  h+='</div><p class="small muted" id="med-conf-dica"'+(cf.exigidos.length?'':' style="display:none"')+'>'+esc(medConfDica(cf))+'</p><div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Cancelar</button><button class="btn primary" type="button" id="med-conf-vi" data-action="med-conf-vi"'+(cf.mudancas&&cf.mudancas.length?'':' style="display:none"')+(Date.now()<(cf.viLiberaEm||0)?' disabled':'')+'>Vi a mudança</button><button class="btn primary" type="submit" id="med-conf-ok"'+(cf.mudancas&&cf.mudancas.length?' style="display:none"':'')+(cf.aguarda||Date.now()<(cf.liberaEm||0)?' disabled':'')+'>'+(cf.exigidos.length?'Conferir com ressalva':'Conferir')+'</button></div></form>';
  return h;
}
// atualiza a janela sem recriar as caixas que continuam: a caixa em foco é o mesmo nó (contrato M5, E2b, ponto 8)
function medConfListaAtualiza(){
  var cf=S.medConf,box=document.getElementById('med-conf-contas');if(!cf||!box)return;
  var want={};cf.exigidos.forEach(function(x){want[x.conta]=x.texto});
  Array.prototype.slice.call(box.querySelectorAll('label')).forEach(function(lab){
    var t=lab.querySelector('textarea'),k=t?t.dataset.conta:'';
    if(!(k in want))box.removeChild(lab);
    else{var sp=lab.querySelector('span');if(sp.textContent!==want[k])sp.textContent=want[k]}
  });
  cf.exigidos.forEach(function(x){
    var ja=Array.prototype.some.call(box.querySelectorAll('textarea'),function(t){return t.dataset.conta===x.conta});
    if(ja)return;
    var lab=document.createElement('label');lab.className='med-ressalva';
    var sp=document.createElement('span');sp.textContent=x.texto;
    var ta=document.createElement('textarea');ta.setAttribute('data-conta',x.conta);ta.setAttribute('maxlength','500');ta.setAttribute('rows','3');ta.value=cf.textos[x.conta]||'';
    lab.appendChild(sp);lab.appendChild(ta);box.appendChild(lab);
  });
  var msg=document.getElementById('med-conf-msg');if(msg){msg.textContent=cf.msg||'';msg.style.display=cf.msg?'':'none'}
  var d=document.getElementById('med-conf-dica');if(d){d.textContent=medConfDica(cf);d.style.display=cf.exigidos.length?'':'none'}
  // o rótulo acerta depois do ouvinte de submit, que o repõe ao fim do envio (correção A11); o botão de Vi a mudança cuida do resto
  setTimeout(function(){var o=document.getElementById('med-conf-ok');if(o){o.textContent=cf.exigidos.length?'Conferir com ressalva':'Conferir';o.disabled=!!cf.aguarda||Date.now()<(cf.liberaEm||0)}},0);
  medConfMudouAtualiza();
}
// o que mudou desde a cópia que a pessoa viu, só o que a conferência atesta (contrato M5, correção A1): até 5 linhas
// chaves das linhas de antes do item que ainda conflitam com o valor atual (contrato M5, correção D1, item 3)
function medChavesConflito(it){
  var ks={};
  if(!it||!Array.isArray(it.antes))return ks;
  it.antes.forEach(function(l){
    if(!l||typeof l!=='object'||Array.isArray(l)||typeof l.campo!=='string')return;
    var lv=l.valor===undefined?null:l.valor,cur=it[l.campo]===undefined?null:it[l.campo];
    if(JSON.stringify(lv)===JSON.stringify(cur))return;
    if(l.campo==='apagado'&&lv!==true)return;
    ks[JSON.stringify([l.campo,lv])]=1;
  });
  return ks;
}
// há conflito em b que a não tinha
function medConflitoNovo(a,b){var ka=medChavesConflito(a),kb=medChavesConflito(b);return Object.keys(kb).some(function(k){return !ka[k]})}
function medMudancas(antes,depois){
  var out=[],tA=medTitulos(antes||{}),tD=medTitulos(depois||{}),chaves=[],vistos={};
  Object.keys(antes||{}).concat(Object.keys(depois||{})).forEach(function(k){if(k.indexOf('i_')===0&&!vistos[k]){vistos[k]=1;chaves.push(k)}});
  var igual=function(a,b){return JSON.stringify(a===undefined?null:a)===JSON.stringify(b===undefined?null:b)};
  var quem=function(it,campo){var og=it&&it.origem&&typeof it.origem==='object'?it.origem[campo]:null;return (og&&og.por)||(it&&it.por)||''};
  var com=function(q){return q?', por '+q:''};
  chaves.forEach(function(k){
    var a=antes&&antes[k]&&typeof antes[k]==='object'?antes[k]:null,b=depois&&depois[k]&&typeof depois[k]==='object'?depois[k]:null,t=(b||a||{}).t;
    if(!t||t==='foto'||t==='nota')return;
    var vivoA=!!a&&a.apagado!==true,vivoB=!!b&&b.apagado!==true,tit=tD[k]||tA[k]||'Item';
    if(!vivoA&&vivoB){out.push(tit+': nova'+com(quem(b,'t'))+'.');return}
    if(vivoA&&!vivoB){out.push(tit+': removida'+com(quem(b,'apagado'))+'.');return}
    if(!vivoA||!vivoB)return;
    var n0=out.length;
    (MED_CAMPOS_ITEM[t]||[]).concat(['tipo']).forEach(function(campo){
      if(igual(a[campo],b[campo]))return;
      var nome=(MED_CONF_NOMES[t]||{})[campo],vz=campo==='cano'?'não informado':'vazio',antesTxt=medConfValor(t,campo,a[campo])||vz,depoisTxt=medConfValor(t,campo,b[campo])||vz;
      out.push((nome?tit+', '+nome:tit)+': '+antesTxt+' virou '+depoisTxt+com(quem(b,campo))+'.');
    });
    // conflito novo que nenhuma linha acima mostrou (contrato M5, correção D1, item 3)
    if(out.length===n0&&medConflitoNovo(a,b))out.push(tit+': valores diferentes de dois celulares.');
  });
  if(!igual(antes&&antes.forma,depois&&depois.forma))out.push('A forma do cômodo mudou.');
  if(!igual(antes&&antes.paredes,depois&&depois.paredes))out.push('O lugar das medidas das paredes mudou.');
  if(!igual(antes&&antes.acabamento,depois&&depois.acabamento))out.push('O acabamento mudou.');
  if(out.length>5)return out.slice(0,5).concat(['e mais '+(out.length-5)+' mudanças.']);
  return out;
}
// a lista do que mudou, na janela de conferir: o texto passa por esc (correção A1)
function medMudouHTML(cf){
  if(!cf||!cf.mudancas||!cf.mudancas.length)return '';
  return '<div id="med-conf-mudou" class="med-mudou" role="status"><p class="small"><b>A ficha mudou enquanto a janela estava aberta:</b></p><ul class="small">'+cf.mudancas.map(function(x){return '<li>'+esc(x)+'</li>'}).join('')+'</ul></div>';
}
// a lista e o botão: enquanto ninguém tocou em Vi a mudança, Conferir não envia (correção A1)
function medConfMudouAtualiza(){
  var cf=S.medConf,f=document.getElementById('med-conf-form'),vi=document.getElementById('med-conf-vi');
  if(!cf||cf.tipo!=='conferir'||!f)return;
  var temM=!!(cf.mudancas&&cf.mudancas.length),lista=document.getElementById('med-conf-mudou'),html=temM?medMudouHTML(cf):'';
  var ok=document.getElementById('med-conf-ok'),espera=Date.now()<(cf.liberaEm||0);
  // a lista só é refeita quando o que ela mostra muda; ao mudar, Vi a mudança fica desligado e religa 600 ms depois (correção D1, item 9)
  if(html!==(cf.mudHTML||'')||(temM&&!lista)||(!temM&&lista)){
    cf.mudHTML=html;
    if(temM){if(lista)lista.outerHTML=html;else{var fc=document.getElementById('med-conf-contas');if(fc)fc.insertAdjacentHTML('beforebegin',html)}}
    else if(lista)lista.parentNode.removeChild(lista);
    cf.viLiberaEm=Date.now()+600;medConfViArma();
  }
  if(vi){vi.style.display=temM?'':'none';vi.disabled=Date.now()<(cf.viLiberaEm||0)}
  if(ok){ok.style.display=temM?'none':'';ok.disabled=!!cf.aguarda||espera}
  if(espera)setTimeout(medConfMudouAtualiza,cf.liberaEm-Date.now()+5);
}
// 'Vi a mudança' só liga depois do prazo (600 ms desde a última mudança da lista); ao disparar, confere o prazo de agora: se outra mudança o empurrou, arma de novo para o que falta
function medConfViArma(){
  var cf=S.medConf;if(!cf||cf.tipo!=='conferir')return;
  var falta=(cf.viLiberaEm||0)-Date.now();
  if(falta>0){setTimeout(medConfViArma,falta+5);return}
  var v=document.getElementById('med-conf-vi');if(v)v.disabled=false;
}
// "Vi a mudança": a janela passa a valer a ficha que a pessoa viu agora; Conferir volta desligado por 600 ms (correção A1)
function medConfVi(){
  var cf=S.medConf,c=cf&&cf.tipo==='conferir'?medComodo(cf.cid):null;
  if(!c||!cf.mudancas||!cf.mudancas.length)return;
  cf.v=c.v;cf.visto=JSON.parse(JSON.stringify(c));cf.sig=medSigConf(c);cf.mudancas=[];cf.vNovo=null;cf.msg='';cf.liberaEm=Date.now()+600;
  medConfMudouAtualiza();medConfListaAtualiza();
}
function medConfMsgAtualiza(){var cf=S.medConf,me=document.getElementById('med-conf-msg');if(!cf||!me)return;me.textContent=cf.msg||'';me.style.display=cf.msg?'':'none'}
// nome do aviso numa ressalva, como a tela diz (correção A8): "Paredes por acabar", "Diagonais", "Item removido" ou o título do item
function medContaNome(c,conta){
  var s=String(conta||'');
  if(s==='paredes_acabadas')return 'Paredes por acabar';
  if(s==='diagonal')return 'Diagonais';
  if(s.indexOf('trechos:')===0||s.indexOf('conflito:')===0){var k=s.slice(s.indexOf(':')+1);return medTitulos(c||{})[k]||'Item removido'}
  return '';
}
// a ressalva como a tela mostra: "Ressalva (Paredes por acabar): texto"; a ficha inteira usa o mesmo texto (correção A8)
function medRessalvaTxt(c,r){var nm=medContaNome(c,r&&r.conta),txt=r&&r.texto?String(r.texto):'';return 'Ressalva'+(nm?' ('+nm+')':'')+': '+txt}
// abre a janela: só se pode conferir agora; a chave nasce com a janela
function medAbreConferir(){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null;
  if(!c||!S.canWrite)return;
  var motivo=medNaoPode(c);
  if(motivo){toast(motivo);return}
  // sem usuário conhecido na nuvem, a ressalva guardada não pode ser lida nem apagada: espera a sessão (rodada G, item 1)
  if(window.KL_NUVEM&&!S.usuario){permsCarregar();toast('Ainda estou confirmando quem entrou. Toque de novo em instantes.');return}
  // a ficha mudou sem a pessoa ver: redesenha e não abre; ela olha de novo e toca de novo (correção A4)
  if(m.sujo||medAssinatura()!==m.sig||Date.now()-(m.trocou||0)<2000){m.trocou=0;medEstrutura(true);toast('A ficha mudou. Olhe de novo antes de conferir.');return}
  var exig=medExigidos(c),volta=medRessGuardada(c.id,'conferir');
  // o texto antigo entra só nas contas desta janela que têm texto guardado; sem nenhuma, a mensagem não sai (rodada G, item 2)
  var textos={};exig.forEach(function(x){if(volta&&typeof volta[x.conta]==='string'&&volta[x.conta].trim()!=='')textos[x.conta]=volta[x.conta]});
  var voltou=Object.keys(textos).length>0;
  S.medConf={cid:c.id,v:c.v,visto:JSON.parse(JSON.stringify(c)),mudancas:[],vNovo:null,aguarda:false,liberaEm:0,chave:KlNet.novaChave(),textos:textos,msg:voltou?'O texto escrito antes voltou. Confira antes de enviar.':'',exigidos:exig,tipo:'conferir',sig:medSigConf(c),falta:!!medFaltas(c),tentou:false,resposta:false,enviando:false};
  openModal(medConfModalHTML());
}
// abre a janela "Desfazer a conferência": o motivo vai para o histórico (contrato M5, E2b, ponto 9)
function medAbreDesfazer(){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null;
  if(!c||!S.canWrite)return;
  var motivo=medNaoPode(c);
  if(motivo){toast(motivo);return}
  // sem usuário conhecido na nuvem, espera a sessão (rodada G, item 1)
  if(window.KL_NUVEM&&!S.usuario){permsCarregar();toast('Ainda estou confirmando quem entrou. Toque de novo em instantes.');return}
  var volta=medRessGuardada(c.id,'desfazer');
  S.medConf={cid:c.id,v:c.v,chave:KlNet.novaChave(),textos:volta||{},msg:volta?'O texto escrito antes voltou. Confira antes de enviar.':'',exigidos:[],tipo:'desfazer',sig:'',falta:false,tentou:false,resposta:false,enviando:false};
  openModal(medConfModalHTML());
}
// envio da janela de desfazer (form data-form="med-desfazer"): a mesma tabela de respostas da conferência
async function subMedDesfazer(f){
  var cf=S.medConf;if(!cf||!f.isConnected)return false;
  var t=f.querySelector('textarea[name="motivo"]'),motivo=t?t.value.trim():'';
  cf.textos.motivo=t?t.value:'';
  cf.msg='';cf.tentou=true;cf.enviando=true;
  var r=null;
  try{r=await KlNet.api('POST','/api/medicao/desfazer',{chave:cf.chave,id:cf.cid,v:cf.v,motivo:motivo})}catch(e){r=null}finally{cf.enviando=false}
  return medRespostaConferir(cf,f,r);
}
function medGuardaDoc(doc,id){if(doc&&id)S.medicoes=(S.medicoes||[]).map(function(x){return x&&x.id===id?Object.assign({},doc,{id:id}):x})}
// envio da janela (form data-form="med-conferir"): só devolve true, e a janela fecha, quando a conferência valeu ou o cômodo sumiu
async function subMedConferir(f){
  var cf=S.medConf;if(!cf||!f.isConnected)return false;
  if(cf.mudancas&&cf.mudancas.length){toast('Toque em Vi a mudança antes de conferir.',true);return false}
  if(cf.aguarda){toast('A ficha mudou. Confira de novo.',true);return false}
  var ress=[],curtas=[];
  Array.prototype.forEach.call(f.querySelectorAll('textarea[data-conta]'),function(t){
    var txt=t.value.trim();cf.textos[t.dataset.conta]=t.value;
    if(Array.from(txt).length>=10)ress.push({conta:t.dataset.conta,texto:txt});else curtas.push(t);
  });
  Array.prototype.forEach.call(f.querySelectorAll('.med-erro-campo'),function(e){e.parentNode.removeChild(e)});
  if(curtas.length){
    curtas.forEach(function(t){var d=document.createElement('div');d.className='med-erro med-erro-campo';d.textContent='Escreva pelo menos 10 letras.';t.parentNode.appendChild(d)});
    curtas[0].focus();return false;
  }
  if(!window.KlNet||typeof KlNet.api!=='function'){toast('Recurso indisponível nesta tela.',true);return false}
  cf.msg='';
  var r=null;
  cf.tentou=true;cf.enviando=true;
  try{r=await KlNet.api('POST','/api/medicao/conferir',{chave:cf.chave,id:cf.cid,v:cf.v,ressalvas:ress})}catch(e){r=null}finally{cf.enviando=false}
  return medRespostaConferir(cf,f,r);
}
// a resposta de /api/medicao/conferir (contrato M5, E2a, ponto 7): 200 fecha; o resto fica aberto; rede ou 500 guardam a mesma chave
function medRespostaConferir(cf,f,r){
  if(r&&!(r.status===200&&!(r.json&&r.json.ok===true)))cf.tentou=false;
  var st=r?r.status:0,j=r&&r.json,mens=j&&j.mensagem?String(j.mensagem):'',ag=function(){if(window.KlNet&&KlNet.agora)KlNet.agora()};
  if(!r||st>=500||(st===200&&(!j||j.ok!==true))){toast('Não consegui falar com o servidor. Tente de novo.',true);return false}
  if(st===401){toast('Sua sessão terminou. Entre de novo.',true);return false}
  if(st===403){toast(mens||'Sem permissão.',true);return false}
  if(st===200&&j&&j.medicao){
    medGuardaDoc(j.medicao,cf.cid);
    var rs=j.medicao.conferencia&&Array.isArray(j.medicao.conferencia.ressalvas)?j.medicao.conferencia.ressalvas:[];
    cf.resposta=true;
    toast(cf.tipo==='desfazer'?'Conferência desfeita.':j.medicao.estado!=='conferida'?'A ficha mudou depois da conferência. Confira de novo.':rs.length?'Medição conferida com ressalva.':'Medição conferida.');
    ag();medRele();
    if(f.isConnected)closeModal();
    return false;
  }
  if(st===404||(st===409&&j&&j.erro==='nao_conferida')){toast(mens||'Não foi possível conferir. Tente de novo.',true);ag();return !!f.isConnected}
  // 409 de versão, 422 e qualquer outra resposta: fica aberta, com chave nova
  if(st===422&&j&&j.erro==='ressalva'){
    cf.msg='Falta explicar um aviso. Escreva a ressalva abaixo.';
    (Array.isArray(j.contas)?j.contas:[]).forEach(function(k){if(!cf.exigidos.some(function(x){return x.conta===k}))cf.exigidos.push({conta:k,texto:'Este aviso precisa de uma ressalva.'})});
  }
  else if(st===409&&j&&j.erro==='versao'){cf.msg='A ficha mudou. Confira de novo.';cf.aguarda=true}
  else cf.msg=mens||'Não foi possível conferir. Tente de novo.';
  cf.chave=KlNet.novaChave();ag();
  if(!f.isConnected)return false;
  // 409 e 422: a lista muda sem recriar as caixas que continuam (contrato M5, E2b, ponto 3)
  if(cf.tipo!=='desfazer'&&document.getElementById('med-conf-contas')){medConfListaAtualiza();return false}
  openModal(medConfModalHTML());
  return false;
}

