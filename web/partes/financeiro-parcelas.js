/* ---------- financeiro ---------- */
function parcInfo(p){
  var L=p.parcelas||[],hoje=todayISO(),tot=0,pago=0,venc=[],prox=null,vs=0;
  L.forEach(function(x,i){
    var v=Number(x.valor)||0;tot+=v;
    if(x.pagoEm){pago+=v}
    else if(x.vence&&x.vence<hoje){var o=Object.assign({i:i},x);venc.push(o);vs+=v}
    else if(x.vence&&(!prox||x.vence<prox.vence))prox=Object.assign({i:i},x);
  });
  return {n:L.length,total:tot,pago:pago,aberto:tot-pago,venc:venc,vencSum:vs,prox:prox};
}
function payHTML(p){
  if(!modOn('financeiro'))return '';
  var pi=parcInfo(p);if(!pi.n)return '';
  var pct=pi.total?Math.min(100,pi.pago/pi.total*100):0;
  return '<div class="pay"><div class="kv"><span>Pago</span><b>'+money(pi.pago)+' de '+money(pi.total)+'</b></div>'+
    '<div class="warr'+(pi.venc.length?' out':'')+'" aria-hidden="true"><i style="width:'+pct.toFixed(1)+'%"></i></div>'+
    (pi.venc.length?'<div class="warr-t out">'+pi.venc.length+(pi.venc.length>1?' parcelas vencidas · ':' parcela vencida · ')+money(pi.vencSum)+'</div>'
      :(pi.prox?'<div class="warr-t muted">Próxima: '+money(pi.prox.valor)+' em '+fmtDate(pi.prox.vence)+'</div>':'<div class="warr-t ok">Quitado</div>'))+'</div>';
}
function finPanelHTML(d){
  if(!modOn('financeiro'))return '';
  var rows=d.projs.filter(function(p){return p.parcelas&&p.parcelas.length});
  var h='<section class="p-sec"><h3>Pagamentos'+(d.inadAuto?' <span class="small" style="color:var(--bad)">'+money(d.inadAuto)+' em atraso</span>':'')+'</h3>'+(S.canWrite&&!window.KL_CAMPO&&modOn('financeiro')?'<div class="card-actions"><button class="btn sm" data-action="verificar-cobr">Verificar pagamentos no banco</button></div>':'');
  if(!rows.length)return h+'<div class="sec-empty">Nenhum plano de pagamento lançado. Use o botão Pagamentos no projeto para registrar entrada e parcelas.</div></section>';
  rows.forEach(function(p){
    var pi=parcInfo(p);
    h+='<div class="item"><div class="item-top"><b class="t">'+esc(p.nome)+'</b><span class="small muted">'+money(pi.pago)+' pago de '+money(pi.total)+'</span></div>';
    (p.parcelas||[]).forEach(function(x,i){
      var atraso=!x.pagoEm&&x.vence&&x.vence<todayISO(),dd=atraso?diasEntre(x.vence,todayISO()):0;
      var st=x.pagoEm?badge('ok','Pago em '+fmtDate(x.pagoEm)):(atraso?badge('bad','Vencida há '+dd+(dd===1?' dia':' dias')):badge('neutral','A vencer'));
      h+='<div class="pl"><span>'+esc(x.tipo||'Parcela')+' · '+fmtDate(x.vence)+'</span><b>'+money(x.valor)+'</b>'+st+
        cobrancaBtn(p,x,i)+(atraso&&modOn('whatsapp')?'<button class="btn sm" data-action="cobrar" data-p="'+esc(p.id)+'" data-i="'+i+'">Cobrar</button>':'')+'</div>';
    });
    h+=(S.canWrite?'<div class="card-actions"><button class="btn sm" data-action="pagamentos" data-id="'+esc(p.id)+'">Editar pagamentos</button></div>':'')+'</div>';
  });
  return h+'</section>';
}
function pgRow(x){
  x=x||{};
  var trava=temBoletoParcela(x);
  return '<div class="pg-row'+(trava?' com-boleto':'')+'"><input type="hidden" name="pg_id" value="'+esc(x.id||'')+'"><input type="text" name="pg_tipo" aria-label="Descrição" placeholder="Parcela" value="'+esc(x.tipo||'')+'">'+
    '<input type="number" name="pg_valor" aria-label="Valor" min="0" step="0.01" inputmode="decimal" value="'+(typeof x.valor==='number'?x.valor:'')+'">'+
    '<input type="date" name="pg_vence" aria-label="Vencimento" value="'+esc(x.vence||'')+'">'+
    '<input type="date" name="pg_pago" aria-label="Pago em" value="'+esc(x.pagoEm||'')+'">'+
    '<span class="pg-btns"><button type="button" class="btn sm" data-action="pg-hoje" title="Marcar como pago hoje">Pago hoje</button><button type="button" class="btn sm" data-action="pg-del" aria-label="Remover linha">×</button></span></div>';
}
function temBoletoParcela(x){var c=x&&x.cobranca;return !!(c&&(c.id||c.status==='emitindo')&&c.status!=='paga'&&c.status!=='cancelada'&&!x.pagoEm)}
function novoIdParcela(){var a=new Uint8Array(5);crypto.getRandomValues(a);return 'pc'+Array.prototype.map.call(a,function(b){return ('0'+b.toString(16)).slice(-2)}).join('')}
function pgSum(){
  var el=$('#pg-sum');if(!el)return;
  var t=0;document.querySelectorAll('#pg-rows [name=pg_valor]').forEach(function(i){t+=Number(i.value)||0});
  var dif=Math.round((t-(S.pgValor||0))*100)/100;
  el.className='pg-sum'+(S.pgValor&&dif!==0?' bad':'');
  el.textContent='Soma das linhas: '+money(t)+' · Valor do projeto: '+money(S.pgValor)+(S.pgValor&&dif!==0?' · diferença de '+money(Math.abs(dif))+(dif>0?' a mais':' a menos'):'');
}
function cobrancaBtn(p,x,i){
  if(!S.canWrite||window.KL_CAMPO||!modOn('financeiro')||x.pagoEm)return '';
  var c=x.cobranca;
  if(c&&c.url&&c.status!=='cancelada')return '<a class="btn sm" href="'+esc(c.url)+'" target="_blank" rel="noopener">Boleto</a>';
  if(c&&c.linha&&c.status!=='cancelada')return '<button class="btn sm" data-action="ver-linha" data-linha="'+esc(c.linha)+'">Copiar linha do boleto</button>';
  var pid=x.id?' data-pid="'+esc(x.id)+'"':'';
  if(c&&c.status==='emitindo')return '<button class="btn sm" data-action="gerar-boleto" data-p="'+esc(p.id)+'" data-i="'+i+'"'+pid+'>Gerar boleto</button><button class="btn sm" data-action="liberar-boleto" data-p="'+esc(p.id)+'" data-i="'+i+'"'+pid+' title="Use se a emissão falhou e o boleto não aparece no banco">Liberar</button>';
  return '<button class="btn sm" data-action="gerar-boleto" data-p="'+esc(p.id)+'" data-i="'+i+'"'+pid+'>Gerar boleto</button>';
}
