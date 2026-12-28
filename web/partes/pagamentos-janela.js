function pgGerar(){
  var V=Math.round((S.pgValor||0)*100);
  if(!V){toast('Informe o valor do projeto antes de gerar as parcelas.');return}
  var E=Math.round((num($('#f-gv').value)||0)*100),N=Math.max(1,Math.floor(num($('#f-gn').value)||1)),d1=$('#f-g1').value,de=$('#f-gd').value||todayISO();
  if(E>V){toast('A entrada é maior que o valor do projeto.');return}
  if(!d1){toast('Informe o primeiro vencimento.');return}
  var R=V-E,base=Math.floor(R/N),rows=[];
  if(E>0)rows.push({tipo:'Entrada',valor:E/100,vence:de,pagoEm:null});
  if(R>0)for(var i=0;i<N;i++){var c=i===N-1?R-base*(N-1):base;rows.push({tipo:'Parcela '+(i+1)+'/'+N,valor:c/100,vence:toISO(addMonths(d1,i)),pagoEm:null})}
  var comBoleto=(S.pgAntes||[]).filter(temBoletoParcela);
  if(comBoleto.length){toast('Há parcelas com boleto emitido. Ajuste as outras linhas à mão ou cancele os boletos no banco antes de gerar de novo.',true);return}
  $('#pg-rows').innerHTML=rows.map(function(r){return pgRow(r)}).join('');pgSum();
}
function modalPagamentos(id){
  var p=projById(id);if(!p)return;
  S.pgValor=typeof p.valor==='number'?p.valor:0;
  // parcelas antigas ganham id agora, para o boleto continuar ligado à parcela certa
  var L=(p.parcelas||[]).map(function(x){return x.id?x:Object.assign({},x,{id:novoIdParcela()})});S.pgAntes=L;
  openModal('<form data-form="pagamentos" data-id="'+esc(id)+'"><h2>Pagamentos</h2><p class="lead">'+esc(p.nome)+' · '+esc(nomeCliente(p.clienteId))+' · '+money(p.valor)+'</p>'+
    '<div class="pg-gen"><div class="full small muted" style="margin-bottom:8px">Gerar entrada e parcelas (substitui as linhas abaixo)</div>'+
    fld('f-gv','Entrada (R$)','<input id="f-gv" type="number" min="0" step="0.01" inputmode="decimal">')+
    fld('f-gd','Data da entrada','<input id="f-gd" type="date" value="'+todayISO()+'">')+
    fld('f-gn','Número de parcelas','<input id="f-gn" type="number" min="1" step="1" value="3">')+
    fld('f-g1','1º vencimento','<input id="f-g1" type="date" value="'+toISO(addMonths(todayISO(),1))+'">','As demais vencem todo mês, no mesmo dia.')+
    '<div class="full" style="margin-bottom:12px"><button type="button" class="btn sm" data-action="pg-gerar">Gerar parcelas</button></div></div>'+
    '<div class="pg-row h"><span>Descrição</span><span>Valor (R$)</span><span>Vencimento</span><span>Pago em</span><span></span></div>'+
    '<div id="pg-rows">'+L.map(function(x){return pgRow(x)}).join('')+'</div>'+
    '<button type="button" class="btn sm" data-action="pg-add">+ Adicionar linha</button><div id="pg-sum" class="pg-sum"></div>'+
    '<p class="hint">Parcela com vencimento passado e sem data de pagamento deixa o cliente como inadimplente.</p>'+actions('','Salvar pagamentos')+'</form>');
  pgSum();
}
async function subPagamentos(f){
  var fd=formObj(f),id=f.dataset.id,ids=fd.getAll('pg_id'),t=fd.getAll('pg_tipo'),v=fd.getAll('pg_valor'),d=fd.getAll('pg_vence'),g=fd.getAll('pg_pago'),L=[];
  var antes=S.pgAntes||[],porId={};antes.forEach(function(x){porId[x.id]=x});
  for(var i=0;i<v.length;i++){
    var val=num(v[i]);if(val==null||val<=0||!d[i])continue;
    var velha=ids[i]&&porId[ids[i]];
    // mantém o que a tela não mostra (boleto emitido, valor líquido…) e troca só o que foi editado
    var nova=Object.assign({},velha||{},{id:velha?velha.id:novoIdParcela(),tipo:String(t[i]||'').trim()||'Parcela',valor:Math.round(val*100)/100,vence:d[i],pagoEm:g[i]||null});
    delete nova.cobranca; // o boleto quem guarda é o servidor (pode ter mudado enquanto a janela estava aberta)
    L.push(nova);
  }
  // parcela com boleto emitido não pode sumir nem mudar de valor ou vencimento sem cancelar no banco
  for(var k=0;k<antes.length;k++){
    var a=antes[k];if(!temBoletoParcela(a))continue;
    var n=L.find(function(x){return x.id===a.id});
    if(!n||n.valor!==a.valor||n.vence!==a.vence){toast('A parcela "'+(a.tipo||'Parcela')+'" já tem boleto emitido. Para mudar valor, vencimento ou remover, cancele o boleto no banco primeiro.',true);return false}
  }
  L.sort(function(a,b){return a.vence.localeCompare(b.vence)});
  return save(function(){return db.doc('projetos/'+id).update({parcelas:L})},'Pagamentos salvos.');
}
