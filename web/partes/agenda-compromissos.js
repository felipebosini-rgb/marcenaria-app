/* ---------- compromissos manuais da agenda ---------- */
function compById(id){return (S.compromissos||[]).find(function(x){return x.id===id})}
function compProjOpts(clienteId,sel){
  var L=S.projetos.filter(function(p){return !clienteId||p.clienteId===clienteId}).sort(porNome);
  return opt('','Sem projeto',!sel)+L.map(function(p){return opt(p.id,p.nome+(clienteId?'':' · '+nomeCliente(p.clienteId)),p.id===sel)}).join('');
}
function compEndCliente(id){var c=id?S.clientes.find(function(x){return x.id===id}):null;return c?enderecoCompleto(c):''}
// botão "Abrir a medição" no compromisso ligado a um projeto (M6): fica fora do fieldset, para quem só lê também
function compBotaoMedicao(c){
  if(!c||c.cancelado||!c.projetoId||window.KL_CAMPO||!projById(c.projetoId))return '';
  if(!S.canWrite&&!medComodosVivos(c.projetoId).length)return '';
  return '<p><button type="button" class="btn" data-action="aviso-medicao" data-id="'+esc(c.projetoId)+'">Abrir a medição</button></p>';
}
function modalCompromisso(id,dataIni){
  var c=id?compById(id):null;
  if(id&&!c){toast('Este compromisso foi excluído.');return}
  var v=c||{data:dataIni||todayISO(),dias:1},ro=!podeAgenda();
  var cs=S.clientes.slice().sort(porNome);
  var cliOpts=opt('','Sem cliente',!v.clienteId)+cs.map(function(x){return opt(x.id,x.nome,x.id===v.clienteId)}).join('');
  if(v.clienteId&&!cs.some(function(x){return x.id===v.clienteId}))cliOpts+=opt(v.clienteId,'Cliente removido',true);
  openModal('<form data-form="compromisso" data-id="'+esc(id||'')+'"><h2>'+(c?(ro?'Compromisso':'Editar compromisso'):'Novo compromisso')+'</h2>'+
    (c&&(c.criadoPor||c.responsavel)?'<p class="lead small muted">'+[c.criadoPor?'Criado por '+esc(c.criadoPor==='atendente'?'atendente do WhatsApp':c.criadoPor)+(c.criadoEm?' em '+esc(fmtDate(String(c.criadoEm))):''):'',c.responsavel?'Responsável: '+esc(c.responsavel):'',c.clienteConfirmou?'Cliente confirmou':''].filter(Boolean).join(' · ')+'</p>':'')+
    (c&&c.cancelado?'<p class="lead small"><span class="badge warn">Desmarcada</span>'+(c.canceladoPor?' por '+esc(c.canceladoPor):'')+(c.canceladoEm?' em '+esc(fmtDate(String(c.canceladoEm).slice(0,10))):'')+'</p>':'')+
    '<fieldset'+(ro?' disabled':'')+' style="border:0;padding:0;margin:0;min-width:0">'+
    '<div class="two">'+fld('f-kt','Título','<input id="f-kt" name="titulo" type="text" maxlength="120" required value="'+esc(v.titulo||'')+'">','Ex.: medição, visita técnica, reunião, feriado.')+
    fld('f-ky','Tipo','<select id="f-ky" name="tipo">'+Object.keys(COMP_TIPO).map(function(t){return opt(t,COMP_TIPO[t].n,(v.tipo||'manual')===t)}).join('')+'</select>')+'</div>'+
    '<div class="two">'+fld('f-kd','Data','<input id="f-kd" name="data" type="date" required value="'+esc(v.data||'')+'">')+
    fld('f-kn','Dias','<input id="f-kn" name="dias" type="number" min="1" max="60" step="1" value="'+(Math.max(1,Math.floor(Number(v.dias)||1)))+'">','Sem horário, pode durar até 60 dias.')+'</div>'+
    '<div class="two">'+fld('f-kh','Início','<input id="f-kh" name="hora" type="time" value="'+esc(v.hora||'')+'">','Em branco: o dia inteiro.')+
    fld('f-kf','Fim','<input id="f-kf" name="horaFim" type="time" value="'+esc(v.horaFim||'')+'">')+'</div>'+
    '<div class="two">'+fld('f-kc','Cliente','<select id="f-kc" name="clienteId">'+cliOpts+'</select>')+
    fld('f-kp','Projeto','<select id="f-kp" name="projetoId">'+compProjOpts(v.clienteId||'',v.projetoId||'')+'</select>')+'</div>'+
    fld('f-ke','Endereço','<input id="f-ke" name="endereco" type="text" maxlength="300" value="'+esc(v.endereco||'')+'" data-auto="'+esc(c?'':compEndCliente(v.clienteId))+'">','Ao escolher o cliente, vem o endereço dele.')+
    fld('f-ko','Observação','<textarea id="f-ko" name="obs" rows="3" maxlength="2000">'+esc(v.obs||'')+'</textarea>')+
    '</fieldset>'+
    compBotaoMedicao(c)+
    (ro?'<div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Fechar</button></div>':
      actions(c?'<button type="button" class="btn danger" data-action="del" data-kind="compromisso" data-id="'+esc(c.id)+'">Excluir compromisso</button>':'',c?'Salvar':'Criar compromisso'))+'</form>');
}
// cliente trocado: refaz a lista de projetos e, se o endereço ainda é o que veio do cliente (ou está vazio), troca
function compClienteMudou(sel){
  var ps=$('#f-kp'),pe=$('#f-ke');
  if(ps){var atual=ps.value,pj=projById(atual);ps.innerHTML=compProjOpts(sel.value,pj&&pj.clienteId===sel.value?atual:'')}
  if(pe){var novo=compEndCliente(sel.value);if(!pe.value||pe.value===pe.dataset.auto)pe.value=novo;pe.dataset.auto=novo}
}
async function subCompromisso(f){
  if(!podeAgenda()){toast('Seu perfil não cria nem altera compromissos da agenda.');return false}
  var fd=formObj(f),id=f.dataset.id;
  var d={titulo:String(fd.get('titulo')||'').trim().replace(/\s+/g,' '),data:fd.get('data')||'',hora:fd.get('hora')||'',horaFim:fd.get('horaFim')||'',
    dias:Math.floor(num(fd.get('dias'))||1),clienteId:fd.get('clienteId')||'',projetoId:fd.get('projetoId')||'',
    endereco:String(fd.get('endereco')||'').trim(),obs:String(fd.get('obs')||'').trim(),tipo:COMP_TIPO[fd.get('tipo')]?fd.get('tipo'):'manual'};
  if(!d.titulo){toast('Informe o título do compromisso.');return false}
  if(!/^\d{4}-\d{2}-\d{2}$/.test(d.data)){toast('Informe a data do compromisso.');return false}
  if(d.horaFim&&!d.hora){toast('Informe o horário de início antes do horário de fim.');return false}
  if(d.hora&&d.horaFim&&d.horaFim<=d.hora){toast('O horário de fim precisa ser depois do início.');return false}
  if(d.dias<1||d.dias>60){toast('Duração: de 1 a 60 dias.');return false}
  if(d.hora&&d.dias>1){toast('Compromisso com horário dura um dia só. Deixe 1 dia ou apague o horário.');return false}
  var pj=d.projetoId?projById(d.projetoId):null;
  if(pj&&!d.clienteId)d.clienteId=pj.clienteId;
  if(pj&&pj.clienteId!==d.clienteId){toast('O projeto escolhido é de outro cliente.');return false}
  // ligação com cliente ou projeto que não existe mais: não reenvia (o servidor recusaria)
  var c=id?compById(id):null;
  if(c&&d.clienteId===c.clienteId&&!S.clientes.some(function(x){return x.id===d.clienteId}))delete d.clienteId;
  if(c&&d.projetoId===c.projetoId&&d.projetoId&&!pj)delete d.projetoId;
  var ok;
  if(c)ok=await save(function(){return db.doc('compromissos/'+id).update(d)},'Compromisso salvo.');
  else{var ref=db.collection('compromissos').doc();id=ref.id;d.criadoEm=todayISO();ok=await save(function(){return ref.set(d)},'Compromisso criado.')}
  if(ok&&id)gcalSoon('k:'+id);
  return ok;
}
