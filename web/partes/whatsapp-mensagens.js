/* ---------- WhatsApp ---------- */
function waPhone(c){
  var t=String(c&&c.telefone||'').replace(/\D/g,'').replace(/^0+/,'');
  if(!t)return '';
  if(t.length<=11)t=(S.cfg.wa.ddi||'55')+t;
  return t.length>=12?t:'';
}
function fillTpl(t,v){
  return t.replace(/\{(\w+)\}/g,function(m,k){return v[k]!=null?v[k]:''}).replace(/[ \t]+\n/g,'\n').replace(/ {2,}/g,' ').trim();
}
function waVars(c,p,x){
  var v={cliente:String(c.nome||'').split(' ')[0],empresa:S.cfg.wa.empresa||S.marca.nome||('nossa '+oNegocio().slice(2)),projeto:p?p.nome:'',valor:p?money(p.valor):'',prazo:'',instalacao:'data a combinar',garantia:'',fimGarantia:'',parcela:'',vencimento:'',cronograma:''};
  if(p){
    if(p.previsao)v.prazo='Previsão de entrega: '+fmtDate(p.previsao)+'.';
    if(p.instalacaoEm)v.instalacao=fmtDate(p.instalacaoEm)+(p.instalacaoHora?' às '+p.instalacaoHora:'');
    else if(p.previsao)v.instalacao=fmtDate(p.previsao);
    var g=garantia(p);v.garantia=(typeof p.garantiaMeses==='number')?p.garantiaMeses:12;
    if(g.fim)v.fimGarantia=fmtDate(g.fim);
    var pi=parcInfo(p),q=(x&&x.i!=null)?(p.parcelas||[])[x.i]:(pi.venc[0]||pi.prox);
    if(q){v.parcela=money(q.valor);v.vencimento=fmtDate(q.vence)}
  }
  return v;
}
function cronogramaTxt(d){
  var fila=filaLista(),L=d.projs.filter(function(p){return p.status==='producao'||p.status==='instalacao'}).sort(function(a,b){return filaKey(a).localeCompare(filaKey(b))});
  if(!L.length)return 'No momento não há pedidos em andamento.';
  return L.map(function(p,i){
    var pt=[];
    if(p.inicioProducao||p.fimProducao)pt.push('produção '+rangeTxt(p.inicioProducao,p.fimProducao));
    if(p.instalacaoEm)pt.push('instalação '+fmtDate(p.instalacaoEm).slice(0,5)+(p.instalacaoHora?' às '+p.instalacaoHora:''));
    if(p.previsao)pt.push('entrega prevista '+fmtDate(p.previsao).slice(0,5));
    var pos=fila.indexOf(p)+1;
    return (i+1)+') '+p.nome+': '+(pt.length?pt.join('; '):'datas a definir')+(p.status==='producao'&&pos?' (nº '+pos+' na fila de produção)':'');
  }).join('\n');
}
function buildMsg(tipo,c,p,x){
  var t=S.cfg.wa.modelos[tipo]||DEFAULT_CFG.wa.modelos[tipo]||'';
  var v=waVars(c,p,x);
  if(tipo==='cronograma')v.cronograma=cronogramaTxt(D.get(c.id));
  return fillTpl(t,v);
}
function waLink(){
  var a=$('#wa-link'),w=S.wa;if(!a||!w)return;
  var d=D.get(w.cid),ph=d?waPhone(d.c):'',msg=($('#f-wamsg')||{}).value||'';
  if(ph&&msg.trim()){a.href='https://wa.me/'+ph+'?text='+encodeURIComponent(msg);a.removeAttribute('aria-disabled')}
  else{a.removeAttribute('href');a.setAttribute('aria-disabled','true')}
}
function modalWhats(cid,pid,tipo,idx){
  var d=D.get(cid);if(!d)return;
  var c=d.c,p=pid?projById(pid):null;
  if(!tipo)tipo=p?({orcamento:'orcamento',producao:'producao',instalacao:'instalacao',finalizado:'finalizado'}[p.status]):'cronograma';
  S.wa={cid:cid,pid:p?p.id:null,tipo:tipo,idx:idx==null?null:idx};
  var ph=waPhone(c),ks=p?Object.keys(TIPOS):['cronograma'];
  var msg=buildMsg(tipo,c,p,idx!=null?{i:idx}:null);
  openModal('<h2>Avisar cliente</h2><p class="lead">'+esc(c.nome)+' · '+(ph?'+'+esc(ph):'telefone não cadastrado ou incompleto')+'</p>'+
    fld('f-watipo','Tipo de aviso','<select id="f-watipo">'+ks.map(function(k){return opt(k,TIPOS[k],k===tipo)}).join('')+'</select>')+
    fld('f-wamsg','Mensagem','<textarea id="f-wamsg" rows="9">'+esc(msg)+'</textarea>','Você pode editar o texto antes de abrir o WhatsApp.')+
    '<div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Fechar</button><a id="wa-link" class="btn primary" data-action="wa-click" target="_blank" rel="noopener">Abrir no WhatsApp</a></div>'+
    '<p class="hint" style="margin-top:10px">O WhatsApp abre com a mensagem pronta e você toca em enviar. O sistema não envia sozinho.'+(ph?'':' Cadastre o telefone do cliente, com DDD, para liberar o botão.')+'</p>');
  waLink();
}
