function schedHTML(p){
  if(!modOn('agenda'))return '';
  var h='';
  if(p.inicioProducao||p.fimProducao)h+='<div class="kv"><span>Produção</span><b>'+rangeTxt(p.inicioProducao,p.fimProducao)+'</b></div>';
  if(p.instalacaoEm)h+='<div class="kv"><span>Instalação</span><b>'+fmtDate(p.instalacaoEm).slice(0,5)+(p.instalacaoHora?' às '+esc(p.instalacaoHora):'')+'</b></div>';
  if(modOn('gcal')&&p.gcal&&(p.gcal.prod||p.gcal.inst||p.gcal.ent))h+='<div class="kv"><span>Google Agenda</span><b>Sincronizado</b></div>';
  return h;
}
function eventos(o){
  o=o||{};var ev=[];
  S.projetos.forEach(function(p){
    if(o.clienteId&&p.clienteId!==o.clienteId)return;
    if(p.status==='orcamento'||p.status==='finalizado')return;
    var cn=nomeCliente(p.clienteId);
    if(p.inicioProducao||p.fimProducao)ev.push({kind:'prod',ini:p.inicioProducao||p.fimProducao,fim:p.fimProducao||p.inicioProducao,p:p,cn:cn});
    if(p.instalacaoEm)ev.push({kind:'inst',ini:p.instalacaoEm,fim:isoAdd(p.instalacaoEm,Math.max(1,p.instalacaoDias||1)-1),p:p,cn:cn,hora:p.instalacaoHora||''});
    if(p.previsao)ev.push({kind:'ent',ini:p.previsao,fim:p.previsao,p:p,cn:cn});
  });
  // compromissos manuais (visita, medição, reunião, feriado): com horário duram um dia; sem horário, de 1 a 60 dias
  (S.compromissos||[]).forEach(function(c){
    if(!c.data)return;
    if(o.clienteId&&c.clienteId!==o.clienteId)return;
    var d=Math.max(1,Math.floor(Number(c.dias)||1));
    ev.push({kind:'comp',ini:c.data,fim:c.hora?c.data:isoAdd(c.data,d-1),c:c,cn:c.clienteId?nomeCliente(c.clienteId):'',hora:c.hora||''});
  });
  if(!o.semFin&&modOn('financeiro'))S.projetos.forEach(function(p){
    if(o.clienteId&&p.clienteId!==o.clienteId)return;
    (p.parcelas||[]).forEach(function(x,i){if(!x.pagoEm&&x.vence)ev.push({kind:'pg',ini:x.vence,fim:x.vence,p:p,cn:nomeCliente(p.clienteId),x:x,i:i,bad:x.vence<todayISO()})});
  });
  return ev;
}
var ORD={inst:0,comp:1,ent:2,prod:3,pg:4};
function ordEv(a,b){return (ORD[a.kind]-ORD[b.kind])||String(a.hora||'').localeCompare(String(b.hora||''))}
// tipos de compromisso: manual (o de sempre), visita técnica (a atendente marca, com aprovação) e assistência
var COMP_TIPO={manual:{n:'Compromisso',c:'k-comp'},visita_tecnica:{n:'Visita técnica',c:'k-vis'},assistencia:{n:'Assistência',c:'k-assist'}};
function evChip(e){
  if(e.kind==='comp'){
    var k=e.c,hr=k.hora?k.hora+(k.horaFim?'–'+k.horaFim:''):'',tp=COMP_TIPO[k.tipo]||COMP_TIPO.manual;
    return '<button class="ev '+tp.c+(k.cancelado?' cancelado':'')+'" data-action="comp" data-id="'+esc(k.id)+'"><b>'+esc((k.cancelado?'Desmarcada · ':'')+(hr?tp.n+' · '+hr:tp.n))+'</b><span>'+esc(k.titulo)+'</span>'+(e.cn?'<span>'+esc(e.cn)+'</span>':'')+'</button>';
  }
  var p=e.p,label={prod:'Produção',inst:'Instalação'+(e.hora?' · '+e.hora:''),ent:'Entrega prevista',pg:(e.x&&e.x.tipo||'Parcela')+' · '+money(e.x&&e.x.valor)}[e.kind];
  return '<button class="ev k-'+e.kind+(e.bad?' bad':'')+'" data-action="'+(e.kind==='pg'?'pagamentos':'evento')+'" data-id="'+esc(p.id)+'"><b>'+esc(label)+'</b><span>'+esc(p.nome)+'</span><span>'+esc(e.cn)+'</span></button>';
}
function agendaControls(){
  return '<div class="bar agbar"><div class="seg" role="group" aria-label="Visão">'+
    '<button class="btn sm" data-action="ag-view" data-v="mes" aria-pressed="'+(S.agView!=='cronograma')+'">Mês</button>'+
    '<button class="btn sm" data-action="ag-view" data-v="cronograma" aria-pressed="'+(S.agView==='cronograma')+'">Cronograma</button></div>'+
    '<button class="btn sm" data-action="ag-prev">‹ Anterior</button><button class="btn sm" data-action="ag-hoje">Hoje</button><button class="btn sm" data-action="ag-next">'+(S.agView==='cronograma'?'Próxima ›':'Próximo ›')+'</button>'+
    (podeAgenda()?'<button class="btn sm primary" data-action="comp-novo">Novo compromisso</button>':'')+
    (S.downloads&&!window.KL_CAMPO?'<button class="btn sm" data-action="ag-csv">Baixar agenda (.csv)</button>':'')+
    (modOn('gcal')&&S.mcp&&S.canWrite?'<button class="btn sm" data-action="gcal-sync"'+(S.gcalRun?' disabled':'')+'>'+(S.gcalRun?'Sincronizando…':'Sincronizar Google Agenda')+'</button>':'')+'</div>';
}
function viewAgenda(){return S.agView==='cronograma'?viewGantt():viewMes()}
// ----- agenda do mês (pedido do Felipe, 30/11/2026, no molde do app da cerimonialista) -----
// Calendário de segunda a domingo com pontinhos nas cores da legenda (no computador, até 2 nomes no dia), painel do dia
// tocado e lista corrida: no mês atual, de hoje até hoje+29; em outro mês, o mês inteiro. Item de vários dias (produção,
// instalação longa, compromisso sem horário) tem pontinho em todos os dias, mas aparece uma vez só na lista: no dia em
// que começa, com "até", ou no primeiro dia da lista, com "desde", se já tinha começado.
var MES_LONGO=['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
function mesIni(off){var d=parseISO(todayISO());d.setDate(1);d.setMonth(d.getMonth()+off);return toISO(d)}
function mesFim(ini){var d=parseISO(ini);return toISO(new Date(d.getFullYear(),d.getMonth()+1,0))}
function temTipo(t){return (S.compromissos||[]).some(function(c){return c.tipo===t})}
// cor de cada item (a mesma da legenda); x = desmarcado (aparece apagado e riscado)
function corEv(e){if(e.kind==='comp')return {manual:'comp',visita_tecnica:'vis',assistencia:'assist'}[e.c.tipo]||'comp';return e.kind==='pg'&&e.bad?'bad':e.kind}
function nomeEv(e){if(e.kind==='comp')return (e.c.hora?e.c.hora+' ':'')+e.c.titulo;return (e.kind==='inst'&&e.hora?e.hora+' ':'')+e.p.nome}
// nome do tipo, para o leitor de tela (a cor dos pontinhos não é lida)
function nomeTipo(e){return e.kind==='pg'?(e.bad?'parcela vencida':'parcela'):e.kind==='comp'?String(e.c.tipo==='visita_tecnica'?'visita técnica':e.c.tipo==='assistencia'?'assistência':'compromisso'):({prod:'produção',inst:'instalação',ent:'entrega prevista'})[e.kind]||''}
function evX(e){return e.kind==='comp'&&!!e.c.cancelado}
// cartãozinho com o período, para item de vários dias
function evChipPer(e,per){var h=evChip(e);return per?h.replace(/<\/button>$/,'<span class="ev-per">'+esc(per)+'</span></button>'):h}
function diaMes(iso){var d=parseISO(iso);return d.getDate()+' '+MES[d.getMonth()]}
function agDia(iso){
  var ini=mesIni(S.mes),fim=mesFim(ini);
  if(iso<ini||iso>fim){S.mes+=iso<ini?-1:1;S.diaSel=iso}else S.diaSel=S.diaSel===iso?'':iso;
  render();
  var b=$('.cal-dia[data-d="'+iso+'"]');if(b)b.focus({preventScroll:true}); // o foco do teclado volta ao dia tocado
  var x=$('#ag-dia');if(x&&x.getBoundingClientRect().top>innerHeight-80)x.scrollIntoView({behavior:'smooth',block:'nearest'});
}
function viewMes(){
  var ev=eventos({semFin:!!window.KL_CAMPO}),hoje=todayISO(),mIni=mesIni(S.mes),mFim=mesFim(mIni),md=parseISO(mIni);
  var gIni=isoAdd(mIni,-((md.getDay()+6)%7)),nDias=Math.ceil((diasEntre(gIni,mFim)+1)/7)*7,gFim=isoAdd(gIni,nDias-1);
  if(S.diaSel&&(S.diaSel<gIni||S.diaSel>gFim))S.diaSel='';
  function doDia(iso){return ev.filter(function(e){return e.ini<=iso&&iso<=e.fim}).sort(ordEv)}
  var h='<div class="ag-range">'+MES_LONGO[md.getMonth()].replace(/^./,function(x){return x.toUpperCase()})+' de '+md.getFullYear()+'</div>'+
    '<div class="cal"><div class="cal-sem" aria-hidden="true">'+['seg','ter','qua','qui','sex','sáb','dom'].map(function(x){return '<span>'+x+'</span>'}).join('')+'</div><div class="cal-grade">';
  for(var i=0;i<nDias;i++){
    var iso=isoAdd(gIni,i),l=doDia(iso),cores={},pts='';
    l.forEach(function(e){var c=corEv(e),x=evX(e);if(!(c in cores)||cores[c])cores[c]=x});
    Object.keys(cores).forEach(function(c){pts+='<i class="pt c-'+c+(cores[c]?' x':'')+'"></i>'});
    h+='<button type="button" class="cal-dia'+(iso<mIni||iso>mFim?' fora':'')+(iso===hoje?' hoje':'')+(iso===S.diaSel?' sel':'')+(l.length?' tem':'')+'" data-action="ag-dia" data-d="'+iso+'" aria-label="'+esc(fmtDate(iso)+(l.length?': '+l.map(nomeTipo).join(', '):''))+'" aria-pressed="'+(iso===S.diaSel)+'">'+
      '<b>'+parseISO(iso).getDate()+'</b>'+(pts?'<span class="pts">'+pts+'</span>':'')+
      (l.length?'<span class="cal-tit">'+l.slice(0,2).map(function(e){return '<em class="c-'+corEv(e)+(evX(e)?' x':'')+'">'+esc(nomeEv(e))+'</em>'}).join('')+(l.length>2?'<em class="mais">+'+(l.length-2)+'</em>':'')+'</span>':'')+
      '</button>';
  }
  h+='</div></div><div class="legend"><span><i class="pt-l c-prod"></i>Produção</span><span><i class="pt-l c-inst"></i>Instalação</span><span><i class="pt-l c-ent"></i>Entrega prevista</span>'+(window.KL_CAMPO?'':'<span><i class="pt-l c-comp"></i>Compromisso</span>'+(temTipo('visita_tecnica')?'<span><i class="pt-l c-vis"></i>Visita técnica</span>':'')+(temTipo('assistencia')?'<span><i class="pt-l c-assist"></i>Assistência</span>':''))+(modOn('financeiro')&&!window.KL_CAMPO?'<span><i class="pt-l c-pg"></i>Parcela a receber</span><span><i class="pt-l c-bad"></i>Parcela vencida</span>':'')+'</div>';
  // painel do dia tocado
  if(S.diaSel){
    var ds=S.diaSel,ld=doDia(ds);
    h+='<section class="ag-dia" id="ag-dia"><div class="ag-dia-h"><h3>'+DOW[parseISO(ds).getDay()]+', '+diaMes(ds)+'</h3>'+(podeAgenda()?'<button type="button" class="btn sm primary" data-action="comp-novo" data-d="'+ds+'">Novo compromisso</button>':'')+
      '<button type="button" class="btn sm" data-action="ag-dia-fechar">Fechar</button></div>'+
      (ld.length?'<div class="ag-dia-l">'+ld.map(function(e){return evChipPer(e,e.fim>e.ini?'de '+diaMes(e.ini)+' a '+diaMes(e.fim):'')}).join('')+'</div>':'<div class="sec-empty">Nada neste dia.</div>')+'</section>';
  }
  // lista corrida
  var lIni=S.mes===0?hoje:mIni,lFim=S.mes===0?isoAdd(hoje,29):mFim;
  var lc=ev.filter(function(e){return e.ini<=lFim&&e.fim>=lIni}).map(function(e){return {e:e,d:e.ini<lIni?lIni:e.ini}})
    .sort(function(a,b){return a.d.localeCompare(b.d)||ordEv(a.e,b.e)});
  var corpo='',ult='';
  lc.forEach(function(x){
    if(x.d!==ult){
      if(ult)corpo+='</div></div>';
      ult=x.d;var dd=parseISO(x.d),dif=diasEntre(hoje,x.d);
      corpo+='<div class="lc-dia'+(x.d===hoje?' hoje':'')+'"><div class="lc-data"><b>'+dd.getDate()+'</b><span>'+MES[dd.getMonth()]+'</span></div><div class="lc-itens"><p class="lc-rot">'+DOW[dd.getDay()]+(dif===0?' · hoje':dif===1?' · amanhã':dif>1&&dif<7?' · em '+dif+' dias':'')+'</p>';
    }
    var e=x.e,per=e.fim>e.ini?(e.ini<lIni?'desde '+diaMes(e.ini)+', ':'')+'até '+diaMes(e.fim):'';
    corpo+=evChipPer(e,per);
  });
  if(ult)corpo+='</div></div>';
  h+='<section class="p-sec"><h3>'+(S.mes===0?'Próximos compromissos <span class="small">próximos 30 dias</span>':'Tudo de '+MES_LONGO[md.getMonth()]+' de '+md.getFullYear())+'</h3>'+
    (corpo?'<div class="lc">'+corpo+'</div>':'<div class="sec-empty">'+(S.mes===0?'Nada marcado nos próximos 30 dias.':'Nada marcado neste mês.')+'</div>')+'</section>';
  return h+semData();
}
function semData(){
  var L=S.projetos.filter(function(p){return (p.status==='producao'&&!(p.inicioProducao&&p.fimProducao))||(p.status==='instalacao'&&!p.instalacaoEm)});
  if(!L.length)return '';
  return '<section class="p-sec"><h3>Sem data na agenda <span class="small">'+L.length+'</span></h3>'+L.map(function(p){
    var falta=p.status==='producao'?'Falta definir início e fim da produção':'Falta definir a data da instalação';
    return '<div class="item"><div class="item-top"><b class="t">'+esc(p.nome)+'</b>'+badge(p.status==='producao'?'prod':'inst',LABEL[p.status])+'</div><div class="small muted">'+esc(nomeCliente(p.clienteId))+' · '+falta+'</div>'+
      (S.canWrite&&!window.KL_CAMPO?'<div class="card-actions"><button class="btn sm primary" data-action="agendar" data-id="'+esc(p.id)+'">Agendar</button></div>':'')+'</div>';
  }).join('')+'</section>';
}
function filaKey(p){return (p.inicioProducao||p.fimProducao||p.previsao||'9999-99-99')+'|'+p.id}
function filaLista(){return S.projetos.filter(function(p){return p.status==='producao'||p.status==='instalacao'}).sort(function(a,b){return filaKey(a).localeCompare(filaKey(b))})}
function viewGantt(){
  var ini=weekIni(S.semana),N=42,fim=isoAdd(ini,N-1),hoje=todayISO(),rows=filaLista();
  var h='<div class="ag-range">'+fmtCurto(ini)+' a '+fmtCurto(fim)+' de '+parseISO(fim).getFullYear()+' · cronograma da fábrica</div>';
  if(!rows.length)return h+'<div class="empty"><h3>Nenhum projeto em produção ou instalação</h3><div>Quando um orçamento for aprovado, o projeto entra na fila da fábrica.</div></div>';
  function pos(iso){return diasEntre(ini,iso)}
  function barra(k,a,b,p,txt){
    var i0=Math.max(0,pos(a)),i1=Math.min(N-1,pos(b));if(i1<i0)return '';
    return '<button class="gb k-'+k+'" style="left:'+(i0/N*100).toFixed(3)+'%;width:'+((i1-i0+1)/N*100).toFixed(3)+'%" data-action="evento" data-id="'+esc(p.id)+'" title="'+esc(txt)+'">'+esc(txt)+'</button>';
  }
  var head='<div class="g-row g-head"><div class="g-lab muted small">Fila da fábrica</div><div class="g-track">';
  for(var w=0;w<6;w++)head+='<span>'+fmtCurto(isoAdd(ini,7*w))+'</span>';
  head+='</div></div>';
  var tl=pos(hoje),today=(tl>=0&&tl<N)?'<i class="g-today" style="left:'+((tl+0.5)/N*100).toFixed(3)+'%"></i>':'';
  var body=rows.map(function(p,i){
    var t='';
    if(p.inicioProducao||p.fimProducao)t+=barra('prod',p.inicioProducao||p.fimProducao,p.fimProducao||p.inicioProducao,p,'Produção '+rangeTxt(p.inicioProducao,p.fimProducao));
    if(p.instalacaoEm)t+=barra('inst',p.instalacaoEm,isoAdd(p.instalacaoEm,Math.max(1,p.instalacaoDias||1)-1),p,'Instalação '+fmtDate(p.instalacaoEm).slice(0,5)+(p.instalacaoHora?' '+p.instalacaoHora:''));
    if(p.previsao&&pos(p.previsao)>=0&&pos(p.previsao)<N)t+='<button class="gb k-ent" style="left:'+((pos(p.previsao)+0.5)/N*100).toFixed(3)+'%" data-action="evento" data-id="'+esc(p.id)+'" title="Entrega prevista '+fmtDate(p.previsao).slice(0,5)+'" aria-label="Entrega prevista '+fmtDate(p.previsao).slice(0,5)+'"></button>';
    if(!t&&!(p.inicioProducao||p.fimProducao||p.instalacaoEm||p.previsao))t='<span class="g-none">Sem datas na agenda</span>';
    return '<div class="g-row"><div class="g-lab"><span class="n">'+(i+1)+'</span><b>'+esc(p.nome)+'</b><small>'+esc(nomeCliente(p.clienteId))+' · '+LABEL[p.status]+'</small></div><div class="g-track">'+today+t+'</div></div>';
  }).join('');
  return h+'<div class="gantt"><div class="g-in">'+head+body+'</div></div>'+
    '<div class="legend"><span><i style="background:var(--prod-bar)"></i>Produção</span><span><i style="background:var(--inst-bar)"></i>Instalação</span><span><i style="background:var(--fin-bar)"></i>Entrega prevista</span><span><i style="background:var(--accent)"></i>Hoje</span></div>';
}
function rsBtn(dot,label,n,tab){
  return '<button class="rs" data-action="goto" data-tab="'+tab+'"><span class="dot" style="background:'+dot+'"></span><span class="lb">'+label+'</span><b>'+n+'</b></button>';
}
function semanaResumo(){
  if(!modOn('agenda'))return '';
  var a=weekIni(0),b=isoAdd(a,6),ev=eventos({semFin:true});
  var ni=ev.filter(function(e){return e.kind==='inst'&&e.ini<=b&&e.fim>=a}).length;
  var ne=ev.filter(function(e){return e.kind==='ent'&&e.ini>=a&&e.ini<=b}).length;
  return '<h2 style="margin-top:14px">Esta semana</h2>'+rsBtn('var(--inst-bar)','Instalações',ni,'agenda')+rsBtn('var(--fin-bar)','Entregas previstas',ne,'agenda');
}
function modalAgendar(id){
  var p=projById(id);if(!p)return;
  openModal('<form data-form="agendar" data-id="'+esc(id)+'"><h2>Agendar</h2><p class="lead">'+esc(p.nome)+' · '+esc(nomeCliente(p.clienteId))+'</p>'+
    '<div class="two">'+fld('f-ai','Início da produção','<input id="f-ai" name="inicioProducao" type="date" value="'+esc(p.inicioProducao||'')+'">')+
    fld('f-af','Fim da produção','<input id="f-af" name="fimProducao" type="date" value="'+esc(p.fimProducao||'')+'">')+'</div>'+
    '<div class="two">'+fld('f-ad','Data da instalação','<input id="f-ad" name="instalacaoEm" type="date" value="'+esc(p.instalacaoEm||'')+'">')+
    fld('f-ah','Horário','<input id="f-ah" name="instalacaoHora" type="time" value="'+esc(p.instalacaoHora||'')+'">')+'</div>'+
    '<div class="two">'+fld('f-adi','Dias de instalação','<input id="f-adi" name="instalacaoDias" type="number" min="1" step="1" value="'+(p.instalacaoDias||1)+'">')+
    fld('f-ap','Entrega prevista','<input id="f-ap" name="previsao" type="date" value="'+esc(p.previsao||'')+'">')+'</div>'+
    actions('','Salvar agenda')+'</form>');
}
async function subAgendar(f){
  var fd=formObj(f),id=f.dataset.id;
  var i=fd.get('inicioProducao')||null,e=fd.get('fimProducao')||null;
  if(i&&e&&e<i){toast('O fim da produção não pode ser antes do início.');return false}
  var okA=await save(function(){return db.doc('projetos/'+id).update({inicioProducao:i,fimProducao:e,instalacaoEm:fd.get('instalacaoEm')||null,instalacaoHora:fd.get('instalacaoHora')||null,
    instalacaoDias:Math.max(1,Math.floor(num(fd.get('instalacaoDias'))||1)),previsao:fd.get('previsao')||null})},'Agenda salva.');
  if(okA)gcalSoon(id);
  return okA;
}
