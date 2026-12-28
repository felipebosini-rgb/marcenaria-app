// grava o campo em foco quando a pessoa toca num botão da ficha (no iPhone, tocar em botão não tira o foco do campo)
function medGravaAberto(){
  var a=document.activeElement;
  if(S.med&&a&&a.dataset&&a.dataset.canoItem&&a.closest&&a.closest('#ficha-med')){medCanoGravaTrecho(a);return}
  if(S.med&&a&&a.dataset&&a.dataset.item&&a.closest&&a.closest('#ficha-med'))medGravaCampo(a);
}
// grava um campo de medida ou de texto: um item por gravação, com revVista (a rev vista na tela). Só grava se o valor mudou
// em relação ao que o campo mostrava quando recebeu o foco (ini). Valor inválido ou erro vão para o rascunho (m.rasc).
function medGravaCampo(el){
  if(!el||!/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))return; // botão com data-item também perde o foco, e não é campo
  var m=S.med;
  if(!m||m.descarta||!el||!el.dataset||!el.dataset.item||!el.closest||!el.closest('#ficha-med')||!S.canWrite||!db)return;
  var c=m.comodoId?medComodo(m.comodoId):null;
  if(!c){
    // sessão vencida (ponto 3): o que foi digitado não sai; a pessoa é avisada e o texto fica no campo
    if(m.comodoId&&el.dataset.ini!==undefined&&el.value.trim()!==String(el.dataset.ini).trim()){
      // a mesma frase de medFraseNaoGravado (campo esvaziado tem a sua, correções 4, A4)
      var frase=medFraseNaoGravado(el.dataset.nome||'Medida',medTextoCampo(el).trim());
      toast(frase+' Entre de novo e digite outra vez.',true);
      medGuardaPerdido(frase);
      el.dataset.ini=el.value;
    }
    return;
  }
  var item=el.dataset.item,campo=el.dataset.campo,medida=el.dataset.tipo==='medida',k=item+'.'+campo;
  var txt=el.value==null?'':String(el.value),ini=el.dataset.ini,rev=Number(el.dataset.rev)||0,mostra=medTextoCampo(el).trim(); // mostra: o texto da opção, para as mensagens
  var atual=c[item]&&typeof c[item]==='object'?c[item]:null;
  // sem ini (o campo não passou pelo foco) não dá para saber se a pessoa mudou: então grava
  var zero=medZeroOk(el.dataset.t,campo),mudou=ini===undefined||(medida?medChave(txt,zero)!==medChave(ini,zero):txt.trim()!==String(ini).trim());
  if(!mudou){delete m.rasc[k];if(atual&&rev!==medRevDe(atual)&&medTextoDe(medValorDe(atual,campo)).trim()!==String(ini).trim())m.trocou=Date.now();medCampoAtualiza(el,true);el.dataset.ini=el.value;medFaixaSelo();return}
  var val=null,falha='';
  if(medida){var p=medLe(txt,zero);if(p.erro)falha=p.erro;else if(p.v!==undefined)val=p.v}
  else if(txt.trim())val=txt.trim();
  if(falha){m.rasc[k]={texto:txt,ini:ini,rev:rev,msg:falha,nome:el.dataset.nome||k};medCampoAtualiza(el);medFaixaSelo();return}
  var t=el.dataset.t||(atual&&atual.t),todos=MED_CAMPOS_ITEM[t]||[campo],upd={t:t,revVista:rev},avulso=medAvulso(t),morto=!!atual&&atual.apagado===true;
  if(el.dataset.rot)upd.rot=el.dataset.rot;
  // diagonal: os dois números vão em toda gravação (o servidor os confere com o nome do item)
  if(el.dataset.de!==undefined){upd.de=Number(el.dataset.de);upd.ate=Number(el.dataset.ate)}
  upd[campo]=val;
  // vazio: todos os campos do item sem valor. Com o tipo nunca é vazio (a escolha não é medida)
  var vazio=t!=='foto'&&campo!=='tipo'&&todos.every(function(f){return f===campo?val===null:medValorVazio(atual?atual[f]:undefined)});
  delete m.rasc[k];
  // cópia parcial (sessão vencida, a lista não chegou): o que não sai fica guardado e avisado, sem gravar item novo (correções 5, A1)
  if(!atual&&medSemCopia()&&(vazio||t==='foto'||(campo==='tipo'&&t==='vao'))){var fr=medFraseNaoGravado(el.dataset.nome||'Medida',mostra);toast(fr+' Entre de novo e digite outra vez.',true);medGuardaPerdido(fr);el.dataset.ini=txt;return}
  // 1. tipo esvaziado (a opção "Escolha o tipo"): não grava; a tela volta à escolha vazia
  if(campo==='tipo'&&val===null){if(m.tipos)delete m.tipos[item];medCampoAtualiza(el,true);medFaixaSelo();return}
  // 2. tipo de vão que ainda não nasceu: só a tela guarda a escolha; o vão nasce no primeiro outro campo
  if(campo==='tipo'&&t==='vao'&&!atual){m.tipos=m.tipos||{};m.tipos[item]=val;el.dataset.ini=val;m.sujo=true;medFaixaSelo();return}
  // o ponto nasce com a escolha do tipo: a tela guarda o tipo até a cópia trazer o item (o primeiro envio leva o tipo)
  if(campo==='tipo'&&!atual){m.tipos=m.tipos||{};m.tipos[item]=val}
  // 3. vão, ponto ou obstáculo sem valor que não existe ou está apagado: nada a gravar
  if(avulso&&campo!=='tipo'&&val===null&&(!atual||morto)){el.dataset.ini='';medCampoAtualiza(el,true);medFaixaSelo();return}
  if(vazio){
    if(!atual){el.dataset.ini='';medCampoAtualiza(el,true);medFaixaSelo();return}
    // 4. vão, ponto e obstáculo não ficam apagados por esvaziar: o cartão fica, sem medida, e sai pelo Remover
    if(!avulso)upd.apagado=true;
  }else if(morto){
    // 5. medir de novo um item apagado: manda null nos outros campos do tipo, senão os antigos voltam; o avulso volta
    todos.forEach(function(f){if(f!==campo)upd[f]=null});
    if(avulso)upd.apagado=false;
  }
  // 6. vão ou ponto que nasce (ou volta) leva o tipo da escolha, que a cópia ainda não tem
  if((t==='vao'||t==='ponto')&&(!atual||morto)&&campo!=='tipo'){var tp=medTipoDe(item);if(tp)upd.tipo=tp}
  if(t==='parede'&&el.dataset.rot&&m.extra.indexOf(el.dataset.rot)<0)m.extra.push(el.dataset.rot);
  var ant=ini,sk=m.comodoId+'/'+k; // a chave leva o cômodo: a parede A de um cômodo não se confunde com a de outro
  m.seq=m.seq||{};var sq=(m.seq[sk]||0)+1;m.seq[sk]=sq; // só o último envio de cada campo pode dar erro que vale
  el.dataset.ini=val===null?'':String(val);
  var obj={};obj[item]=upd;
  var cid=m.comodoId,pr;
  try{pr=Promise.resolve(db.collection('medicoes').doc(cid).update(obj))}catch(e){pr=Promise.reject(e)}
  medContasSe();
  pr.then(function(){if(S.med===m){medCampoAtualiza(el);medFaixaSelo();medContasSe()}},function(e){
    if(m.seq[sk]!==sq)return; // erro de um envio já trocado por outro: o último decide
    var msg=erro(e)||'Não foi possível salvar. Tente de novo.';
    // a pessoa saiu do cômodo ou da ficha antes do erro: só avisa o que não entrou
    if(S.med!==m||m.comodoId!==cid){toast((el.dataset.nome||k)+': "'+mostra+'" não foi gravado.',true);return}
    m.rasc[k]={texto:txt,mostra:mostra,ini:ant,rev:rev,msg:msg,nome:el.dataset.nome||k};
    if(ant!==undefined)el.dataset.ini=ant;
    toast(msg);
    medCampoAtualiza(el);
    m.sujo=true;setTimeout(function(){medEstrutura(false)},0);medFaixaSelo();
  });
}
document.addEventListener('pointerdown',function(e){medToqueIni=Date.now();medFrenteEncosta(e);if(S.med&&e.target&&e.target.closest&&e.target.closest('#ficha-med')){clearTimeout(medSoltaT);medToque=true}});
var medSoltaT=0,medToqueIni=0;
function medSolta(){clearTimeout(medSoltaT);medSoltaT=setTimeout(function(){medToque=false;medEstrutura(false);medContasAtualiza()},350)}
document.addEventListener('pointerup',function(){if(medToque)medSolta()});
document.addEventListener('pointercancel',function(e){var t=e.target;if(medEhSelFoto(t)&&document.activeElement!==t)delete t.dataset.rev;if(medToque)medSolta()});
// o data-rev da legenda vale só enquanto o select está em uso (correções 3, B2)
document.addEventListener('focusout',function(e){if(medEhSelFoto(e.target)){delete e.target.dataset.rev;if(medToque)medSolta()}});
// o valor que o campo mostra quando recebe o foco (ou o do rascunho) é o ini da comparação
document.addEventListener('focusin',function(e){
  var el=e.target;
  if(S.med&&el&&el.dataset&&el.dataset.canoItem&&el.closest&&el.closest('#ficha-med')){var rc=S.med.rasc[el.dataset.canoItem+'.cano-'+el.dataset.canoLado+'-'+el.dataset.canoI];el.dataset.ini=rc&&rc.ini!==undefined?rc.ini:el.value;return}
  if(!S.med||!el||!el.dataset||!el.dataset.item||!el.closest||!el.closest('#ficha-med'))return;
  var r=S.med.rasc[el.dataset.item+'.'+el.dataset.campo];
  el.dataset.ini=r&&r.ini!==undefined?r.ini:el.value;
});
document.addEventListener('focusout',function(e){
  var el=e.target;
  if(!S.med||!el||!el.closest||!el.closest('#ficha-med'))return;
  var canoFo=!!(el.dataset&&el.dataset.canoItem),rel=e.relatedTarget,selFo=rel&&rel.getAttribute&&rel.closest&&rel.closest('.med-cano')?medCanoSel(rel):null;
  if(canoFo)medCanoGravaTrecho(el,true);
  if(el.dataset&&el.dataset.item)medGravaCampo(el);
  setTimeout(function(){
    medEstrutura(false);
    if(canoFo)medContasSe();
    if(selFo&&document.activeElement===document.body){var nv=document.querySelector(selFo);if(nv&&nv.focus)nv.focus({preventScroll:true})}
  },0);
});
document.addEventListener('input',function(e){var el=e.target;if(S.med&&el&&el.dataset&&el.dataset.item&&el.dataset.campo==='legenda')medFotoSelMostra(el)});
document.addEventListener('input',function(e){
  var el=e.target;
  if(!S.med||!el||!el.dataset||!el.dataset.item||el.dataset.tipo!=='medida')return;
  var cartao=el.closest('.med-campo');
  if(cartao)medSetTxt(cartao,'.med-leitura',medLeitura(el.value,medZeroOk(el.dataset.t,el.dataset.campo)));
});
// campo de trecho: a leitura (500 mm = 0,50 m) muda ao digitar, sem gravar
document.addEventListener('input',function(e){var el=e.target;if(S.med&&el&&el.dataset&&el.dataset.canoItem){var cartao=el.closest('.med-cano-trecho');if(cartao)medSetTxt(cartao,'.med-leitura',medLeitura(el.value,false))}});
// Enter: valor certo vai para o próximo campo de medida (o focusout grava); no último e em texto, tira o foco; valor inválido fica no campo. Na anotação (textarea), Enter pula linha.
// Enter na escolha (select) também vai ao próximo campo de medida: o select não prende o Enter (contrato M4a, ponto 13)
document.addEventListener('keydown',function(e){
  if(e.key!=='Enter'||!S.med)return;
  if(e.target&&e.target.dataset&&e.target.dataset.canoItem&&e.target.closest&&e.target.closest('#ficha-med')){e.preventDefault();medCanoEnter(e.target);return}
  var el=e.target;
  if(!el||!el.dataset||!el.dataset.item||!el.closest||!el.closest('#ficha-med'))return;
  var escolha=el.tagName==='SELECT';
  if(el.tagName!=='INPUT'&&!escolha)return;
  e.preventDefault();
  if(!escolha&&el.dataset.tipo==='medida'&&medLe(el.value,medZeroOk(el.dataset.t,el.dataset.campo)).erro){medGravaCampo(el);return}
  if(!escolha&&el.dataset.tipo!=='medida'){el.blur();return}
  var prox=medProximoCampo(el);
  if(prox)prox.focus();else el.blur();
});
// próximo campo de medida VISÍVEL depois de el, na ordem da tela: atravessa cartões e seções, e não para em escolha nem em texto
function medProximoCampo(el){
  var lista=Array.prototype.slice.call(document.querySelectorAll('#ficha-med input[data-tipo="medida"][data-item]:not([readonly])')).filter(function(x){return x.getClientRects().length>0});
  // B8: dentro do cartão da frente, a lista só tem os campos do cartão (no último, Enter tira o foco)
  var cartao=el.closest?el.closest('#med-frente-cartao'):null;
  if(cartao)lista=lista.filter(function(x){return cartao.contains(x)});
  return lista.filter(function(x){return !!(el.compareDocumentPosition(x)&Node.DOCUMENT_POSITION_FOLLOWING)})[0]||null;
}
// o seletor nativo pode engolir o pointerup: o focusout da escolha também solta o toque (contrato M4a, ponto 3)
document.addEventListener('focusout',function(e){var el=e.target;if(medToque&&el&&el.tagName==='SELECT'&&el.dataset&&el.dataset.item)medSolta()});
// descrição do obstáculo: a sugestão some quando o campo tem texto, sem redesenhar
document.addEventListener('input',function(e){var el=e.target;if(S.med&&el&&el.dataset&&el.dataset.item&&el.dataset.campo==='desc')medSugDesc(el.dataset.item)});
// sair do navegador ou da aba: grava o que estiver em foco
document.addEventListener('visibilitychange',function(){if(document.hidden)medGravaAberto()});
window.addEventListener('pagehide',medGravaAberto);
