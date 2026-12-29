/* ---------- Google Agenda (agenda do proprietário) ---------- */
var GC='Google Calendar';
function gcalErro(e){
  var c=e&&e.code;
  if(c==='needs_reauth')return 'A conexão com o Google Agenda expirou. Reconecte em Configurações > Conectores no claude.ai.';
  if(c==='server_not_connected'||c==='selection_required'||c==='server_not_found')return 'O Google Agenda não está conectado. Adicione em Configurações > Conectores no claude.ai.';
  if(c==='not_in_manifest'||c==='approval_required'||c==='consent_required')return 'Falta permitir o Google Agenda para este app. Aceite o pedido de permissão e tente de novo.';
  if(c==='blocked_by_policy')return 'A sua organização bloqueou o Google Agenda.';
  if(c==='server_unavailable'||c==='upstream_error'||c==='rate_limited')return 'O Google Agenda não respondeu. Tente de novo em instantes.';
  if(c==='tool_error')return 'O Google Agenda recusou a operação.';
  return 'Não foi possível falar com o Google Agenda.';
}
function gcalPayload(r){var x=r&&r.payload;if(typeof x==='string'){try{x=JSON.parse(x)}catch(e){x=null}}return x}
function gcalDesired(p){
  var out={};
  if(!modOn('gcal')||p.exemplo||(p.status!=='producao'&&p.status!=='instalacao'))return out;
  var cn=nomeCliente(p.clienteId),c=S.clientes.find(function(x){return x.id===p.clienteId}),end=c?enderecoCompleto(c):'';
  var desc='Cliente: '+cn+'\nMaterial: '+(p.material||'não informado')+(p.obs?'\n'+p.obs:'')+'\n\nLançado pelo app Gestão '+prefixoAgenda()+'.';
  function dia(iso,n){return isoAdd(iso,n)+'T00:00:00'}
  if(p.inicioProducao||p.fimProducao){
    var a=p.inicioProducao||p.fimProducao,b=p.fimProducao||p.inicioProducao;
    out.prod={summary:prefixoAgenda()+' · Produção: '+p.nome+' ('+cn+')',startTime:a+'T00:00:00',endTime:dia(b,1),allDay:true,description:desc};
  }
  if(p.instalacaoEm){
    var dias=Math.max(1,p.instalacaoDias||1),h=p.instalacaoHora||'';
    var ev={summary:prefixoAgenda()+' · Instalação'+(h&&dias>1?' às '+h:'')+': '+p.nome+' ('+cn+')',description:desc,location:end};
    if(h&&dias===1){
      var hh=Number(h.slice(0,2)),mm=h.slice(3,5)||'00',fimH=hh+2;
      ev.startTime=p.instalacaoEm+'T'+h.slice(0,5)+':00';
      ev.endTime=fimH<24?p.instalacaoEm+'T'+('0'+fimH).slice(-2)+':'+mm+':00':p.instalacaoEm+'T23:59:00';
      ev.allDay=false;
    }else{ev.startTime=p.instalacaoEm+'T00:00:00';ev.endTime=dia(p.instalacaoEm,dias);ev.allDay=true}
    out.inst=ev;
  }
  if(p.previsao)out.ent={summary:prefixoAgenda()+' · Entrega prevista: '+p.nome+' ('+cn+')',startTime:p.previsao+'T00:00:00',endTime:dia(p.previsao,1),allDay:true,description:desc,location:end};
  return out;
}
function gcalHash(o){return JSON.stringify([o.summary,o.startTime,o.endTime,o.allDay,o.description,o.location||''])}
async function gcalProjeto(p){
  var want=gcalDesired(p),old=p.gcal||{},cal=S.cfg.gcal.calendarId||'',oldCal=old.cal||'';
  var neu={cal:cal},n={criou:0,atualizou:0,apagou:0},falhas=0,lastErr=null;
  for(var k of ['prod','inst','ent']){
    var id=old[k],h=old['h'+k],w=want[k];
    try{
      if(id&&oldCal!==cal){ // trocou de agenda: apaga na antiga
        try{await S.mcp.callTool(GC,'delete_event',Object.assign({eventId:id,notificationLevel:'NONE'},oldCal?{calendarId:oldCal}:{}))}catch(e){if(!(e&&e.code==='tool_error'))throw e}
        id=null;n.apagou++;
      }
      if(w&&!id){
        var r=await S.mcp.callTool(GC,'create_event',Object.assign({notificationLevel:'NONE'},w,cal?{calendarId:cal}:{}));
        var x=gcalPayload(r),nid=x&&(x.id||x.eventId);
        if(!nid)throw {code:'upstream_error'};
        neu[k]=nid;neu['h'+k]=gcalHash(w);n.criou++;
      }else if(w&&id){
        if(h===gcalHash(w)&&oldCal===cal){neu[k]=id;neu['h'+k]=h}
        else{
          await S.mcp.callTool(GC,'update_event',Object.assign({eventId:id,notificationLevel:'NONE'},w,cal?{calendarId:cal}:{}));
          neu[k]=id;neu['h'+k]=gcalHash(w);n.atualizou++;
        }
      }else if(!w&&id){
        try{await S.mcp.callTool(GC,'delete_event',Object.assign({eventId:id,notificationLevel:'NONE'},cal?{calendarId:cal}:{}))}catch(e){if(!(e&&e.code==='tool_error'))throw e}
        n.apagou++;
      }
    }catch(e){
      falhas++;lastErr=e;
      if(old[k]&&oldCal===cal){neu[k]=old[k];neu['h'+k]=old['h'+k]}  // mantém o que já existia
    }
  }
  var vazio=!neu.prod&&!neu.inst&&!neu.ent;
  var igual=JSON.stringify(vazio?null:neu)===JSON.stringify(p.gcal||null);
  if(!igual&&db){
    try{await db.doc('projetos/'+p.id).update({gcal:vazio?null:neu})}catch(e){falhas++;lastErr=lastErr||e}
  }
  return {n:n,falhas:falhas,err:lastErr};
}
// compromisso manual no Google Agenda: um evento por compromisso (id e hash guardados em compromisso.gcal)
function gcalCompDesired(k){
  if(!modOn('gcal')||!k||!k.data||!k.titulo||k.cancelado)return null; // desmarcada: sai do Google Agenda
  var cn=k.clienteId?nomeCliente(k.clienteId):'',pj=k.projetoId?projById(k.projetoId):null;
  var desc=(cn?'Cliente: '+cn+'\n':'')+(pj?'Projeto: '+pj.nome+'\n':'')+(k.obs?k.obs+'\n':'')+'\nLançado pelo app Gestão '+prefixoAgenda()+'.';
  var ev={summary:prefixoAgenda()+' · '+k.titulo+(cn?' ('+cn+')':''),description:desc,location:k.endereco||''};
  if(k.hora){
    var fim=k.horaFim;
    if(!fim){var hh=Number(k.hora.slice(0,2))+1;fim=hh<24?('0'+hh).slice(-2)+k.hora.slice(2,5):'23:59'}
    ev.startTime=k.data+'T'+k.hora.slice(0,5)+':00';ev.endTime=k.data+'T'+fim.slice(0,5)+':00';ev.allDay=false;
  }else{var d=Math.max(1,Math.floor(Number(k.dias)||1));ev.startTime=k.data+'T00:00:00';ev.endTime=isoAdd(k.data,d)+'T00:00:00';ev.allDay=true}
  return ev;
}
async function gcalComp(k){
  var w=gcalCompDesired(k),old=k.gcal||{},cal=S.cfg.gcal.calendarId||'',oldCal=old.cal||'',id=old.id||null;
  var n={criou:0,atualizou:0,apagou:0},neu=null,falhas=0,lastErr=null;
  try{
    if(id&&oldCal!==cal){ // trocou de agenda: apaga na antiga
      try{await S.mcp.callTool(GC,'delete_event',Object.assign({eventId:id,notificationLevel:'NONE'},oldCal?{calendarId:oldCal}:{}))}catch(e){if(!(e&&e.code==='tool_error'))throw e}
      id=null;n.apagou++;
    }
    if(w&&!id){
      var r=await S.mcp.callTool(GC,'create_event',Object.assign({notificationLevel:'NONE'},w,cal?{calendarId:cal}:{}));
      var x=gcalPayload(r),nid=x&&(x.id||x.eventId);
      if(!nid)throw {code:'upstream_error'};
      neu={cal:cal,id:nid,h:gcalHash(w)};n.criou++;
    }else if(w&&id){
      if(old.h===gcalHash(w)&&oldCal===cal)neu={cal:cal,id:id,h:old.h};
      else{await S.mcp.callTool(GC,'update_event',Object.assign({eventId:id,notificationLevel:'NONE'},w,cal?{calendarId:cal}:{}));neu={cal:cal,id:id,h:gcalHash(w)};n.atualizou++}
    }else if(!w&&id){
      try{await S.mcp.callTool(GC,'delete_event',Object.assign({eventId:id,notificationLevel:'NONE'},cal?{calendarId:cal}:{}))}catch(e){if(!(e&&e.code==='tool_error'))throw e}
      n.apagou++;
    }
  }catch(e){falhas++;lastErr=e;neu=k.gcal||null} // falhou: guarda o que já estava e tenta de novo na próxima
  if(JSON.stringify(neu)!==JSON.stringify(k.gcal||null)&&db){
    try{await db.doc('compromissos/'+k.id).update({gcal:neu})}catch(e){falhas++;lastErr=lastErr||e}
  }
  return {n:n,falhas:falhas,err:lastErr};
}
// antes de excluir o compromisso: tira o evento do Google (se não der, o compromisso é excluído assim mesmo)
async function gcalApagaComp(k){
  if(!S.mcp||!k||!k.gcal||!k.gcal.id)return;
  try{await S.mcp.callTool(GC,'delete_event',Object.assign({eventId:k.gcal.id,notificationLevel:'NONE'},k.gcal.cal?{calendarId:k.gcal.cal}:{}))}catch(e){}
}
var gcalTimer=null;
function gcalSoon(id){
  if(!modOn('gcal')||!S.mcp||!S.canWrite)return;
  S.gcalFila=S.gcalFila||{};S.gcalFila[id]=1;
  clearTimeout(gcalTimer);gcalTimer=setTimeout(function(){var ids=Object.keys(S.gcalFila);S.gcalFila={};gcalReconcile(ids,false)},900);
}
async function gcalReconcile(ids,manual){
  if(!S.mcp){if(manual)toast('Google Agenda indisponível nesta visualização.');return}
  if(!modOn('gcal')||!S.canWrite)return;
  if(S.gcalRun){S.gcalPend=S.gcalPend||{};(ids||['*']).forEach(function(i){S.gcalPend[i]=1});return}
  S.gcalRun=true;if(manual)renderControls();
  var tot={criou:0,atualizou:0,apagou:0},falhas=0,err=null;
  try{
    var L=S.projetos.filter(function(p){return !p.exemplo&&(!ids||ids.indexOf(p.id)>=0)&&(p.status!=='orcamento'||p.gcal)});
    for(var p of L){
      var cur=projById(p.id)||p,r=await gcalProjeto(cur);
      tot.criou+=r.n.criou;tot.atualizou+=r.n.atualizou;tot.apagou+=r.n.apagou;falhas+=r.falhas;err=err||r.err;
      if(err&&/^(needs_reauth|server_not_connected|selection_required|not_in_manifest|approval_required|consent_required|blocked_by_policy)$/.test(err.code))break;
    }
    var GRAVE=/^(needs_reauth|server_not_connected|selection_required|not_in_manifest|approval_required|consent_required|blocked_by_policy)$/;
    var K=(err&&GRAVE.test(err.code))?[]:(S.compromissos||[]).filter(function(k){return !ids||ids.indexOf('k:'+k.id)>=0});
    for(var kk of K){
      var ck=compById(kk.id);if(!ck)continue; // excluído durante a sincronização
      var rk=await gcalComp(ck);
      tot.criou+=rk.n.criou;tot.atualizou+=rk.n.atualizou;tot.apagou+=rk.n.apagou;falhas+=rk.falhas;err=err||rk.err;
      if(err&&GRAVE.test(err.code))break;
    }
  }catch(e){falhas++;err=e}
  S.gcalRun=false;
  var pend=S.gcalPend;S.gcalPend=null;
  if(falhas)toast(gcalErro(err)+(tot.criou+tot.atualizou+tot.apagou?' Parte já foi sincronizada.':''));
  else if(manual||tot.criou+tot.atualizou+tot.apagou)toast((tot.criou+tot.atualizou+tot.apagou)?'Google Agenda atualizado: '+tot.criou+' novo(s), '+tot.atualizou+' alterado(s), '+tot.apagou+' removido(s).':'Google Agenda já estava em dia.');
  renderControls();
  if(pend){var k=Object.keys(pend);gcalReconcile(k.indexOf('*')>=0?null:k,false)}
}
