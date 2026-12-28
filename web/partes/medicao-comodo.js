function medModalComodo(){var c=S.med&&S.med.comodoId?medComodo(S.med.comodoId):null;if(c&&S.canWrite)medJanela(c)}
function medRadio(f,nome){var r=f.querySelector('input[name="'+nome+'"]:checked');return r?r.value:''}
// o cômodo já tem alguma medida de parede ou diagonal gravada (a janela avisa que elas ficam guardadas)
function medTemMedidasParedes(c){
  return Object.keys(c).some(function(k){
    if(k.indexOf('i_parede_')!==0&&k.indexOf('i_diagonal_')!==0)return false;
    var x=c[k];
    return !!x&&typeof x==='object'&&!x.apagado&&['comp','compBaixo','compAlto'].some(function(f){return medNumero(x[f])});
  });
}
// janela de novo cômodo (c vazio) ou de edição (c = o cômodo). O id novo é sorteado ao abrir.
function medJanela(c){
  var ed=!!c,v=c||{},ac=v.acabamento||{};
  var id=ed?c.id:db.collection('medicoes').doc().id;
  var pa=ac.paredes||'',pi=ac.piso||'',fo=v.forma||'',pw=v.paredes==='croqui'?'croqui':'ficha';
  // medida de parede ou diagonal por salvar: a escolha de onde estão as paredes não muda até a pessoa resolver (contrato M4b, ponto 19)
  var pend=medRascPrefixo('i_parede_')||medRascPrefixo('i_diagonal_'),tem=ed&&medTemMedidasParedes(c);
  var opc=function(nome,valor,txt,atual){return '<label class="med-opc"><input type="radio" name="'+nome+'" value="'+valor+'"'+(atual===valor?' checked':'')+'><span>'+txt+'</span></label>'};
  var opcP=function(valor,txt){return '<label class="med-opc"><input type="radio" name="paredes_onde" value="'+valor+'"'+(pw===valor?' checked':'')+(pend?' disabled':'')+'><span>'+txt+'</span></label>'};
  var perg=function(nome,titulo,a,b){return '<fieldset class="med-perg" data-perg="'+nome+'"><legend>'+titulo+'</legend><div class="med-opcs">'+a+b+'</div></fieldset>'};
  openModal('<form data-form="med-comodo" novalidate data-id="'+esc(id)+'" data-p="'+esc(S.med.projetoId)+'"'+
    (ed?' data-ed="1" data-n0="'+esc(v.nome||'')+'" data-pa0="'+esc(pa)+'" data-pi0="'+esc(pi)+'" data-fo0="'+esc(fo)+'" data-pw0="'+pw+'"':'')+'>'+
    '<h2>'+(ed?'Editar cômodo':'Novo cômodo')+'</h2>'+
    '<div class="fld"><label for="med-nome">Nome do cômodo</label><input id="med-nome" name="nome" type="text" maxlength="60" autocomplete="off" value="'+esc(v.nome||'')+'">'+
    (ed?'':'<div class="med-sugs">'+MED_SUGESTOES.map(function(s){return '<button type="button" class="btn sm" data-action="med-sugestao" data-nome="'+esc(s)+'">'+esc(s)+'</button>'}).join('')+'</div>')+'</div>'+
    perg('ac_paredes','As paredes já estão acabadas?',opc('ac_paredes','acabadas','Sim',pa),opc('ac_paredes','falta','Falta revestir',pa))+
    perg('ac_piso','O piso já está acabado?',opc('ac_piso','acabado','Sim',pi),opc('ac_piso','falta','Falta o piso',pi))+
    perg('forma','O cômodo tem quatro paredes?',opc('forma','quatro','Sim',fo),opc('forma','outra','Outra forma',fo))+
    perg('paredes_onde','Onde estão as medidas das paredes?',opcP('ficha','Nesta ficha'),opcP('croqui','No croqui do iPad'))+
    (pend?'<p class="small" role="note">Há uma medida de parede ou diagonal por salvar. Corrija ou apague antes de trocar.</p>':'')+
    (tem?'<p class="small muted">As medidas já digitadas ficam guardadas.</p>':'')+
    (ed?'<p class="small muted">Excluir guarda as medidas e as fotos. Dá para restaurar na lista de cômodos.</p>':'')+
    '<div class="actions">'+(ed?'<button type="button" class="btn danger" data-action="med-excluir">Excluir cômodo</button>':'')+'<span class="sp"></span><button type="button" class="btn" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">'+(ed?'Salvar':'Criar cômodo')+'</button></div></form>');
}
function medMostraErros(f,erros){
  f.querySelectorAll('.med-erro').forEach(function(e){e.parentNode.removeChild(e)});
  erros.forEach(function(er){
    var onde=er[0]==='nome'?f.querySelector('#med-nome').parentNode:f.querySelector('[data-perg="'+er[0]+'"]');
    if(!onde)return;
    var d=document.createElement('div');d.className='med-erro';d.textContent=er[1];onde.appendChild(d);
  });
}
// envio da janela (form data-form="med-comodo"): novo cômodo com set, edição só com o que mudou
async function subMedComodo(f){
  var ed=f.dataset.ed==='1',id=f.dataset.id,pid=f.dataset.p;
  var nome=(f.querySelector('#med-nome').value||'').trim(),pa=medRadio(f,'ac_paredes'),pi=medRadio(f,'ac_piso'),fo=medRadio(f,'forma'),pw=medRadio(f,'paredes_onde')||'ficha';
  var erros=[];
  if(!nome)erros.push(['nome','Digite o nome do cômodo.']);
  else if(nome.length>60)erros.push(['nome','O nome vai até 60 letras.']);
  if(!pa)erros.push(['ac_paredes','Escolha uma resposta.']);
  if(!pi)erros.push(['ac_piso','Escolha uma resposta.']);
  if(!fo)erros.push(['forma','Escolha uma resposta.']);
  if(ed&&pw!==f.dataset.pw0&&(medRascPrefixo('i_parede_')||medRascPrefixo('i_diagonal_')))erros.push(['paredes_onde','Há uma medida de parede ou diagonal por salvar. Corrija antes de trocar.']);
  medMostraErros(f,erros);
  if(erros.length)return false;
  if(!db){toast('Armazenamento indisponível nesta visualização.');return false}
  try{
    if(!ed){
      if(medComodosVivos(pid).length>=MED_LIMITE_COMODOS){toast('Este projeto já tem 20 cômodos.');return false}
      var ordem=medComodosDo(pid).reduce(function(mx,x){return Math.max(mx,Number(x.ordem)||0)},0)+1;
      await db.collection('medicoes').doc(id).set({projetoId:pid,nome:nome,ordem:ordem,paredes:pw==='croqui'?'croqui':'ficha',forma:fo,acabamento:{paredes:pa,piso:pi}});
      if(S.med){S.med.comodoId=id;medNovaVisita();medEstrutura(true);medTopo()}
      return true;
    }
    var mud={},ac={};
    if(nome!==f.dataset.n0)mud.nome=nome;
    if(fo!==f.dataset.fo0)mud.forma=fo;
    // as medidas já digitadas não são apagadas ao trocar: só muda o dono das paredes (contrato M4b, ponto 19)
    if(pw!==f.dataset.pw0)mud.paredes=pw;
    if(pa!==f.dataset.pa0)ac.paredes=pa;
    if(pi!==f.dataset.pi0)ac.piso=pi;
    if(Object.keys(ac).length)mud.acabamento=ac;
    if(Object.keys(mud).length)await db.collection('medicoes').doc(id).update(mud);
    return true;
  }catch(e){toast(erro(e));return false}
}
