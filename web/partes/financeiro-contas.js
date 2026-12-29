/* ---------- aba Financeiro: contas a pagar, fluxo de caixa e DAS estimado ---------- */
var CAT_CP={material:'Material',fixa:'Despesa fixa',imposto:'Imposto',outro:'Outro'};
S.contasPagar=[];S.finMes='';S.finRes=null;
function mesISO(d){return d.getFullYear()+'-'+pad(d.getMonth()+1)}
function mesAdd(m,n){var p=m.split('-').map(Number);return mesISO(new Date(p[0],p[1]-1+n,1))}
function mesNome(m){var p=m.split('-');return MES[Number(p[1])-1]+'/'+p[0].slice(2)}
function finControls(){
  var atual=mesISO(new Date()),ms=[];for(var i=-6;i<=6;i++)ms.push(mesAdd(atual,i));
  var sel=S.finMes||atual;
  return '<div class="bar"><select id="fin-mes" aria-label="Mês das contas" style="flex:0 1 220px;width:auto">'+opt('','Todos os meses',!S.finMes)+ms.map(function(m){return opt(m,mesNome(m)+(m===atual?' (este mês)':''),m===S.finMes)}).join('')+'</select>'+
    (S.canWrite?'<button class="btn primary" data-action="conta-nova">+ Conta a pagar</button>':'')+'</div>';
}
// a receber por mês (parcelas em aberto pelo vencimento) e realizado (pagas pelo pagoEm)
function fluxoCaixa(){
  var atual=mesISO(new Date()),meses=[];for(var i=0;i<6;i++)meses.push(mesAdd(atual,i));
  var M={};meses.forEach(function(m){M[m]={mes:m,receber:0,pagar:0,recebido:0,pago:0}});
  var atrasoR=0,atrasoP=0,hoje=todayISO();
  S.projetos.forEach(function(p){(p.parcelas||[]).forEach(function(x){
    var v=Number(x.valor)||0;
    if(x.pagoEm){var mp=String(x.pagoEm).slice(0,7);if(M[mp])M[mp].recebido+=v}
    else if(x.vence){if(x.vence<hoje)atrasoR+=v;var mv=x.vence.slice(0,7);if(M[mv]&&x.vence>=hoje)M[mv].receber+=v;else if(x.vence<hoje)M[atual].receber+=v}
  })});
  S.contasPagar.forEach(function(c){
    var v=Number(c.valor)||0;
    if(c.pagoEm){var mp=String(c.pagoEm).slice(0,7);if(M[mp])M[mp].pago+=v}
    else if(c.vence){if(c.vence<hoje)atrasoP+=v;var mv=c.vence.slice(0,7);if(M[mv]&&c.vence>=hoje)M[mv].pagar+=v;else if(c.vence<hoje)M[atual].pagar+=v}
  });
  return {meses:meses.map(function(m){return M[m]}),atrasoR:atrasoR,atrasoP:atrasoP};
}
function fluxoHTML(){
  var f=fluxoCaixa(),max=1,acum=0;
  f.meses.forEach(function(m){max=Math.max(max,m.receber,m.pagar)});
  var h='<section class="p-sec"><h3>Fluxo de caixa · próximos 6 meses</h3>'+
    '<p class="muted small" style="margin:0 0 8px">A receber: parcelas dos projetos em aberto. A pagar: contas lançadas aqui. O que já venceu e não foi pago entra no mês atual'+(f.atrasoR||f.atrasoP?' (em atraso: '+money(f.atrasoR)+' a receber, '+money(f.atrasoP)+' a pagar)':'')+'.</p>'+
    '<div class="fx">';
  f.meses.forEach(function(m,i){
    var saldo=m.receber-m.pagar;acum+=saldo;
    h+='<div class="fx-m"><div class="fx-h"><b>'+mesNome(m.mes)+'</b><span class="small muted">saldo do mês <b class="num '+(saldo<0?'up':'down')+'">'+money(saldo)+'</b> · acumulado <span class="num">'+money(acum)+'</span></span></div>'+
      '<div class="fx-l"><span>A receber</span><i class="fx-b rec" style="width:'+(m.receber/max*100).toFixed(1)+'%"></i><b class="num">'+money(m.receber)+'</b></div>'+
      '<div class="fx-l"><span>A pagar</span><i class="fx-b pag" style="width:'+(m.pagar/max*100).toFixed(1)+'%"></i><b class="num">'+money(m.pagar)+'</b></div>'+
      (i===0?'<div class="small muted">Realizado no mês: recebido '+money(m.recebido)+' · pago '+money(m.pago)+' · <b class="num '+(m.recebido-m.pago<0?'up':'down')+'">'+money(m.recebido-m.pago)+'</b></div>':'')+'</div>';
  });
  return h+'</div></section>';
}
function contasHTML(){
  var hoje=todayISO(),L=S.contasPagar.filter(function(c){return !S.finMes||String(c.pagoEm||c.vence||'').slice(0,7)===S.finMes||String(c.vence||'').slice(0,7)===S.finMes})
    .sort(function(a,b){return (!!a.pagoEm-!!b.pagoEm)||String(a.vence||'').localeCompare(String(b.vence||''))});
  var aberto=L.filter(function(c){return !c.pagoEm}).reduce(function(t,c){return t+(Number(c.valor)||0)},0);
  var h='<section class="p-sec"><h3>Contas a pagar'+(S.finMes?' · '+mesNome(S.finMes):'')+' <span class="small muted">'+money(aberto)+' em aberto</span></h3>';
  if(!S.contasPagar.length)return h+'<div class="sec-empty">Nenhuma conta ainda. As notas de compra importadas viram contas a pagar sozinhas (pelas duplicatas da nota). Lance aqui aluguel, energia e outras despesas.</div></section>';
  if(!L.length)return h+'<div class="sec-empty">Nenhuma conta neste mês.</div></section>';
  h+='<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Vencimento</th><th>Conta</th><th>Tipo</th><th class="r">Valor</th><th>Situação</th><th></th></tr></thead><tbody>';
  L.forEach(function(c){
    var st=c.pagoEm?badge('ok','Paga em '+fmtDate(c.pagoEm)):c.vence<hoje?badge('bad','Vencida'):badge('neutral','Em aberto');
    if(!c.pagoEm&&c.confirmarVencimento)st+=' '+badge('warn','Confirmar vencimento');
    h+='<tr><td class="num">'+fmtDate(c.vence)+'</td><td><b>'+esc(c.descricao||'')+'</b>'+(c.fornecedor&&(c.descricao||'').indexOf(c.fornecedor)<0?'<div class="small muted">'+esc(c.fornecedor)+'</div>':'')+(c.recorrente?'<div class="small muted">Todo mês</div>':'')+'</td>'+
      '<td>'+esc(CAT_CP[c.categoria]||'Outro')+(c.origem==='nota'?'<div class="small muted">da nota de compra</div>':'')+'</td><td class="r num">'+money(c.valor)+'</td><td>'+st+'</td>'+
      '<td class="r">'+(S.canWrite?(c.pagoEm?'<button class="btn sm" data-action="conta-desfaz" data-id="'+esc(c.id)+'">Desfazer</button>':'<button class="btn sm primary" data-action="conta-paga" data-id="'+esc(c.id)+'">Marcar paga</button>')+
        ' <button class="btn sm" data-action="conta-edita" data-id="'+esc(c.id)+'">Editar</button>':'')+'</td></tr>';
  });
  return h+'</tbody></table></div></section>';
}
function dasHTML(){
  var r=S.finRes,d=r&&r.das;
  var h='<section class="p-sec"><h3>DAS estimado (Simples Nacional)</h3>';
  if(!d)return h+'<div class="sec-empty">'+(S.finRes===false?'Não foi possível calcular agora.':'Calculando…')+'</div></section>';
  var pct=function(x){return x==null?'—':n2(x*100,2)+'%'};
  h+='<div class="custo-res"><div><span class="small muted">Receita bruta 12 meses (RBT12)</span><b class="num">'+money(d.rbt12)+'</b><span class="small muted">'+(d.rbt12Informado?'informada':'somada pelo sistema')+'</span></div>'+
    '<div><span class="small muted">Alíquota efetiva · Anexo '+esc(d.anexo)+'</span><b class="num">'+pct(d.aliquota)+'</b></div>'+
    '<div><span class="small muted">Faturamento de '+mesNome(d.mes)+'</span><b class="num">'+money(d.faturamentoMes)+'</b><span class="small muted">'+(d.base==='notas'?'pelas NF-e autorizadas':'pelas parcelas recebidas')+'</span></div>'+
    '<div><span class="small muted">DAS estimado do mês</span><b class="num">'+(d.das==null?'—':'≈ '+money(d.das))+'</b></div></div>';
  if(d.aviso)h+='<div class="banner warn">'+esc(d.aviso)+'</div>';
  h+='<div class="banner">Estimativa para planejar o caixa: quem apura o DAS é o contador. Marcenaria sob encomenda costuma ser indústria (Anexo II); confirme o anexo com ele.</div>';
  if(S.canWrite&&temPerm('fin.config'))h+='<div class="two">'+fld('das-rbt','RBT12 (R$, deixe vazio para o sistema somar)','<input id="das-rbt" type="number" min="0" step="0.01" inputmode="decimal" value="'+(d.rbt12Informado?d.rbt12:'')+'" placeholder="'+d.sugestaoRbt12+'">','Soma dos 12 meses anteriores: '+money(d.sugestaoRbt12)+'.')+
    fld('das-anx','Anexo','<select id="das-anx">'+opt('II','II · Indústria (padrão)',d.anexo==='II')+opt('I','I · Comércio',d.anexo==='I')+opt('III','III · Serviços',d.anexo==='III')+'</select>')+'</div>'+
    (d.anexo!=='II'?fld('das-man','Alíquota efetiva informada pelo contador (%)','<input id="das-man" type="number" min="0" max="60" step="0.01" value="'+(d.aliquota!=null?n2(d.aliquota*100,2).replace(',','.'):'')+'">'):'')+
    '<div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="das-salvar">Salvar e recalcular</button></div>';
  return h+'</section>';
}
function finCarregar(){
  if(!window.KlNet||!window.KlNet.api){S.finRes=false;return}
  if(!temPerm('fin.ver')&&!temPerm('proj.custo')){S.finRes=false;return}
  window.KlNet.api('GET','/api/financeiro/resumo?mes='+(S.finMes||mesISO(new Date()))).then(function(r){S.finRes=r.status===200?r.json:false;if(S.tab==='financeiro')renderContent()},function(){S.finRes=false});
}
function viewFinanceiro(){
  if(S.finRes===null){S.finRes=undefined;setTimeout(finCarregar,0)}
  return fluxoHTML()+contasHTML()+(S.finRes===false?'':dasHTML());
}
function dasSalvar(el){
  var anx=$('#das-anx').value,rb=$('#das-rbt').value.trim(),man=$('#das-man');
  var o={rbt12:rb===''?null:Number(rb),anexo:anx,mes:S.finMes||mesISO(new Date())};
  if(man)o.aliquotaManual=man.value.trim()===''?null:Number(man.value)/100;
  el.disabled=true;
  cobrApi('POST','/api/financeiro/config',o).then(function(r){el.disabled=false;if(r){S.finRes=r;toast('DAS recalculado.');renderContent()}});
}
function modalConta(id){
  var c=id?S.contasPagar.find(function(x){return x.id===id}):null,v=c||{categoria:'fixa',vence:todayISO()};
  openModal('<form data-form="conta"'+(id?' data-id="'+esc(id)+'"':'')+'><h2>'+(id?'Editar conta':'Nova conta a pagar')+'</h2>'+
    fld('cp-desc','Descrição','<input id="cp-desc" name="descricao" type="text" maxlength="120" required value="'+esc(v.descricao||'')+'" placeholder="ex.: Aluguel do galpão">')+
    '<div class="two">'+fld('cp-forn','Fornecedor','<input id="cp-forn" name="fornecedor" type="text" maxlength="80" value="'+esc(v.fornecedor||'')+'">')+
    fld('cp-cat','Tipo','<select id="cp-cat" name="categoria">'+Object.keys(CAT_CP).map(function(k){return opt(k,CAT_CP[k],k===v.categoria)}).join('')+'</select>')+'</div>'+
    '<div class="two">'+fld('cp-val','Valor (R$)','<input id="cp-val" name="valor" type="number" min="0.01" step="0.01" inputmode="decimal" required value="'+(v.valor||'')+'">')+
    fld('cp-venc','Vencimento','<input id="cp-venc" name="vence" type="date" required value="'+esc(v.vence||'')+'">')+'</div>'+
    fld('cp-pago','Paga em (deixe vazio se ainda não pagou)','<input id="cp-pago" name="pagoEm" type="date" value="'+esc(v.pagoEm||'')+'">')+
    '<label class="chk"><input type="checkbox" name="recorrente"'+(v.recorrente?' checked':'')+'> Repete todo mês (ao marcar como paga, a do mês seguinte é criada)</label>'+
    actions(id?'<button type="button" class="btn" style="color:var(--bad)" data-action="conta-apaga" data-id="'+esc(id)+'">Apagar</button>':'',id?'Salvar':'Lançar conta')+'</form>');
}
async function subConta(f){
  var fd=formObj(f),id=f.dataset.id,val=num(fd.get('valor'));
  var data={descricao:String(fd.get('descricao')||'').trim(),fornecedor:String(fd.get('fornecedor')||'').trim(),categoria:String(fd.get('categoria')||'outro'),valor:val==null?0:Math.round(val*100)/100,
    vence:fd.get('vence')||'',pagoEm:fd.get('pagoEm')||null,recorrente:fd.get('recorrente')==='on'?{cada:'mes'}:null,confirmarVencimento:false};
  if(!data.descricao||!(data.valor>0)||!data.vence){toast('Preencha descrição, valor e vencimento.');return false}
  if(id)return save(function(){return db.doc('contasPagar/'+id).update(data)},'Conta salva.');
  data.origem='manual';data.criadoEm=todayISO();
  return save(function(){return db.collection('contasPagar').doc().set(data)},'Conta lançada.');
}
function contaPaga(id,paga){
  var c=S.contasPagar.find(function(x){return x.id===id});if(!c)return;
  save(function(){return db.doc('contasPagar/'+id).update({pagoEm:paga?todayISO():null,confirmarVencimento:false})},paga?'Conta marcada como paga.':'Pagamento desfeito.').then(function(ok){
    if(!ok||!paga||!c.recorrente)return;
    var prox=toISO(addMonths(c.vence,1)),ja=S.contasPagar.some(function(x){return x.descricao===c.descricao&&x.vence===prox});
    if(!ja)db.collection('contasPagar').doc().set({descricao:c.descricao,fornecedor:c.fornecedor||'',categoria:c.categoria,valor:c.valor,vence:prox,pagoEm:null,recorrente:c.recorrente,origem:'manual',criadoEm:todayISO()});
  });
}
