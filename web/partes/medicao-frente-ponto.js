// ---------- escolha do ponto, lista curta e marca (contrato F3a): o toque só mostra onde se marcou; a medida é a que se digita ----------
function medFrenteFracao(v){return v<0?0:v>1?1:v}
// o item que pode ser aberto na frente: vão, ponto ou obstáculo com parede (apagado só com rascunho)
function medFrenteOk(c,id){
  var it=c[id]&&typeof c[id]==='object'?c[id]:null;
  if(!it||!(it.t==='vao'||it.t==='ponto'||it.t==='obstaculo'))return false;
  return it.apagado===true?medTemRasc(id):!!it.parede;
}
// depois de mudar a escolha, o item ou a marca: redesenha, leva o desenho à vista e põe o foco no cartão ou na escolha, sem rolar
function medFrenteMostra(){
  medEstrutura(true);
  var dv=document.getElementById('med-frente-desenho');if(dv&&dv.scrollIntoView)dv.scrollIntoView({block:'start'});
  var fo=document.getElementById('med-frente-cartao')||document.getElementById('med-frente-escolha');if(fo&&fo.focus)fo.focus({preventScroll:true});
  if(S.med)S.med.frenteTroca=Date.now();
}
// toque duplo (contrato F3, ponto 1): o clique que vem logo depois daquele dedo (até 1 s do pointerdown) e cai nos 400 ms depois da troca da escolha ou do cartão é o segundo toque.
// Vale só para o clique desse dedo: teclado (detail 0) e leitor de tela não são barrados, nem o Enter depois de um toque.
function medFrenteCedo(e){
  if(e&&e.detail===0)return false;
  var m=S.med;if(!m||!m.frenteTroca)return false;
  return medToqueIni>=m.frenteTroca&&medToqueIni<m.frenteTroca+400&&Date.now()-medToqueIni<1000;
}
// a escolha no lugar do cartão: o tipo do ponto novo, ou a lista curta do que o toque pegou
function medFrenteEscolhaHTML(c,escolha){
  var h;
  if(escolha.modo==='tipo'){
    h='<p><b id="med-frente-escolha-t">Marcar ponto na parede '+esc(S.med.frente.letra)+'.</b> O que é?</p>'+
      '<div class="med-frente-opcs">'+MED_TIPOS_PONTO.map(function(o){return '<button class="btn" type="button" data-action="med-frente-tipo" data-tipo="'+esc(o[0])+'">'+esc(o[1])+'</button>'}).join('')+'</div>'+
      '<div class="med-acoes"><button class="btn" type="button" data-action="med-frente-cancela">Cancelar</button></div>'+
      '<p class="small muted">O lugar tocado é só uma marca. As medidas você digita no cartão.</p>';
  }else{
    var tt=medFrenteTitulos(c);
    h='<p><b id="med-frente-escolha-t">O que você quer abrir?</b></p><div class="med-frente-opcs">'+escolha.ids.filter(function(id){return tt[id]}).map(function(id){return '<button class="btn" type="button" data-action="med-frente-abre" data-item="'+esc(id)+'">'+esc(tt[id].titulo)+'</button>'}).join('')+'</div>'+
      (S.canWrite&&medItensVivos(c)<MED_LIMITE_ITENS?'<div class="med-acoes"><button class="btn" type="button" data-action="med-frente-novo">Marcar ponto novo</button></div>':'')+
      '<div class="med-acoes"><button class="btn" type="button" data-action="med-frente-cancela">Cancelar</button></div>';
  }
  return '<div id="med-frente-escolha" role="group" aria-labelledby="med-frente-escolha-t" tabindex="-1">'+h+'</div>';
}
// ações da escolha, do cartão novo e da lista: sem cômodo ou com a cópia perdida, não fazem nada
function medFrenteTipo(tipo){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null;
  if(!m||!c||medSemCopia())return;
  var f=m.frente;
  if(!f||!f.esc||f.esc.modo!=='tipo'||!S.canWrite)return;
  if(medItensVivos(c)>=MED_LIMITE_ITENS){toast('Este cômodo chegou a 200 itens. Crie outro cômodo para continuar.');return}
  if(!MED_TIPOS_PONTO.some(function(o){return o[0]===tipo}))return;
  if(!db){toast('Armazenamento indisponível nesta visualização.');return}
  var cid=m.comodoId,id=medNovoId(c),k=medLista('ponto'),obj={},pr;
  m.tipos=m.tipos||{};m.tipos[id]=tipo;
  medLinhas('ponto');m[k].push(id);
  // uma gravação só: tipo, parede e a revisão vista (0)
  obj[id]={t:'ponto',tipo:tipo,parede:f.letra,revVista:0};
  try{pr=Promise.resolve(db.collection('medicoes').doc(cid).update(obj))}catch(e){pr=Promise.reject(e)}
  f.item=id;f.esc=null;
  medFrenteMostra();
  pr.then(null,function(e){
    var titulo=medRotulo(MED_TIPOS_PONTO,tipo)||tipo;
    if(S.med!==m||m.comodoId!==cid){toast(titulo+': não foi gravado.',true);return}
    if(!medTemRasc(id)){
      m[k]=(m[k]||[]).filter(function(x){return x!==id});
      if(m.tipos)delete m.tipos[id];
      if(m.frente&&m.frente.item===id){medCanoZeraSe(m,'');m.frente.item=''}
    }
    toast(erro(e)||'Não foi possível salvar. Tente de novo.');
    m.sujo=true;medEstrutura(false);
  });
}
function medFrenteNovo(){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null;
  if(!m||!c||medSemCopia()||!m.frente||!S.canWrite||medItensVivos(c)>=MED_LIMITE_ITENS)return;
  m.frente.esc={modo:'tipo'};
  medFrenteMostra();
}
function medFrenteAbre(id){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null;
  if(!m||!c||medSemCopia()||!m.frente)return;
  if(!medFrenteOk(c,id)){toast('Este item mudou. Confira de novo.');m.frente.esc=null;medEstrutura(true);return}
  medGravaAberto();
  medCanoZeraSe(m,id);m.frente.item=id;m.frente.esc=null;m.frente.marca=null;
  medFrenteMostra();
}
function medFrenteCancela(){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null;
  if(!m||!c||medSemCopia()||!m.frente)return;
  m.frente.esc=null;m.frente.marca=null;
  medEstrutura(true);
  var ab=document.querySelector('#med-frente .med-aba[aria-pressed="true"]');if(ab&&ab.focus)ab.focus({preventScroll:true});
}
function medFrenteFecha(){
  var m=S.med;if(!m||!m.comodoId||medSemCopia())return;
  medGravaAberto();
  if(m.frente){medCanoZeraSe(m,'');m.frente.item='';m.frente.esc=null;m.frente.marca=null}
  medEstrutura(true);
  var s=document.getElementById('med-sec-frente');if(s&&s.scrollIntoView)s.scrollIntoView({block:'start'});
  // B8: depois do redesenho e da rolagem, o foco fica na aba ativa
  var ab=document.querySelector('#med-frente .med-aba[aria-pressed="true"]');if(ab&&ab.focus)ab.focus({preventScroll:true});
}

