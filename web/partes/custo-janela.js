function modalCusto(pid){
  var p=projById(pid);if(!p)return;
  var c=JSON.parse(JSON.stringify(p.custo||{itens:[],perda:15,folga:10,mult:2.2}));
  if(c.perda==null)c.perda=15;if(c.folga==null)c.folga=10;if(!c.mult)c.mult=2.2;
  var hs=c.horas||{};
  S.custo={pid:pid,c:c,legado:p.custo?custoLegado(p.custo):null,manter:false,v:Number(p.v)||0,base:JSON.stringify(p.custo||null)};
  openModal('<form data-form="custo" id="custo-form" class="custo"><h2>Custo do projeto</h2><p class="lead">'+esc(p.nome)+' · '+esc(nomeCliente(p.clienteId))+'</p>'+
    '<div class="banner"><span>No SketchUp, exporte a lista de corte do OpenCutList em CSV e importe aqui. Os preços vêm das matérias-primas (notas de compra).</span>'+
    '<label class="btn sm">Importar CSV do OpenCutList<input type="file" id="ocl-in" accept=".csv,.txt,text/csv" hidden></label></div>'+
    '<div class="two">'+fld('cs-perda','Perda no corte das chapas (%)','<input id="cs-perda" type="number" min="0" max="80" step="1" value="'+numCampo(c.perda)+'">')+
    fld('cs-folga','Folga da fita de borda (%)','<input id="cs-folga" type="number" min="0" max="80" step="1" value="'+numCampo(c.folga)+'">')+'</div>'+
    '<h3 class="cs-h">Mão de obra</h3><div class="two">'+fld('cs-hp','Horas de produção','<input id="cs-hp" type="number" min="0" step="0.5" value="'+numCampo(hs.producao)+'" placeholder="0">','Corte, montagem na oficina e acabamento.')+
    fld('cs-hm','Horas de montagem','<input id="cs-hm" type="number" min="0" step="0.5" value="'+numCampo(hs.montagem)+'" placeholder="0">','Instalação na casa do cliente.')+'</div>'+
    '<div class="two">'+fld('cs-vh','Valor da hora (R$)','<input id="cs-vh" type="number" min="0" step="0.01" value="'+numCampo(hs.valorHora)+'" placeholder="padrão da empresa">','<span id="cs-vh-hint">'+vhHint()+'</span>')+
    fld('cs-rt','RT do arquiteto (%)','<input id="cs-rt" type="number" min="0" max="50" step="0.5" value="'+(c.rt!=null?numCampo(Math.round(Number(c.rt)*1000)/10):'')+'" placeholder="0 (sem arquiteto)">','Reserva técnica de quem indicou o projeto. Entra no preço sugerido e na composição.')+'</div>'+
    '<div id="custo-box"></div>'+
    '<div class="actions"><button type="button" class="btn" data-action="custo-add">+ Item (mão de obra, frete, outros)</button><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Salvar custo</button></div></form>');
  // o rascunho de partida (depois do primeiro desenho): a lista pergunta só se o que a pessoa mexeu mudou
  custoDesenha();custoLe();S.custo.inicio=custoRascunho(S.custo.c);precifCarregar();
}
function custoDesenha(){
  var box=$('#custo-box');if(!box||!S.custo)return;
  custoHistLembra();
  custoTravaCampos(!!S.custo.fechar);
  // o motivo digitado sobrevive a qualquer redesenho do painel de fechar
  var mo=$('#cs-motivo');if(S.custo.fechar&&mo)S.custo.fechar.motivo=mo.value;
  var c=custoCalc(S.custo.c),p=projById(S.custo.pid)||{},ms=S.materiais.slice().sort(porNome);
  var semMat=c.itens.filter(function(i){return i.origem==='ocl'&&!i.materialId}).length;
  var h=precosHTML(c);
  // troca pendente: o painel no lugar da tabela, dos ambientes, do resultado e da composição
  if(S.custo.troca){box.innerHTML=h+trocaHTML(c);return}
  // fechamento pendente: o mesmo painel no lugar da tabela (sem o aviso de preços, que mudaria a conta no meio)
  if(S.custo.fechar){box.innerHTML=custoFecharHTML(c);custoRolaFechar();return}
  if(!c.itens.length)h+='<div class="sec-empty">Nenhum item ainda. Importe o CSV do OpenCutList ou adicione itens.</div>';
  else{
    h+='<div class="tbl-wrap"><table class="tbl custo-t"><thead><tr><th>Item</th><th>Matéria-prima</th><th class="r">Qtd</th><th class="r">Preço</th><th class="r">Total</th><th></th></tr></thead><tbody>';
    c.itens.forEach(function(it,i){
      var base=it.base?(it.tipo==='madeira'?n2(it.base.metros||0,1)+' m · '+n2(it.base.area||0,2)+' m²':it.base.area?n2(it.base.area,2)+' m² de peças':it.base.metros?n2(it.base.metros,1)+' m de borda':n2(it.base.pecas,0)+' un'):'';
      var mt=it.materialId?matById(it.materialId):null,exc=it.materialId&&!mt,semHoje=mt&&typeof mt.preco!=='number';
      var marca=exc?'<div class="small" style="color:var(--bad)">matéria-prima excluída</div>':semHoje?'<div class="small" style="color:var(--bad)">sem preço hoje</div>':'';
      var optExc=exc?'<option value="'+esc(it.materialId)+'" selected>'+esc(it.precoSalvo&&it.precoSalvo.nome?it.precoSalvo.nome+' (excluída)':'Matéria-prima excluída')+'</option>':'';
      h+='<tr data-i="'+i+'"><td>'+(it.origem==='ocl'?'<b>'+esc(it.desc)+'</b><div class="small muted">'+base+'</div>':'<input class="cs-desc" type="text" value="'+esc(it.desc||'')+'" placeholder="Descrição" aria-label="Descrição">')+marca+'</td>'+
        '<td><select class="cs-mat" aria-label="Matéria-prima"><option value="">'+(it.origem==='ocl'?'Escolha…':'Sem matéria-prima (valor à mão)')+'</option>'+optExc+ms.map(function(m){return opt(m.id,m.nome,m.id===it.materialId)}).join('')+'</select></td>'+
        '<td class="r"><input class="cs-qtd num" type="number" min="0" step="any" value="'+(Math.round(it.qtd*100)/100)+'" aria-label="Quantidade"><div class="small muted">'+esc(it.un||'')+(it.qtdManual&&it.base?' · <button type="button" class="lnk" data-action="custo-auto" data-i="'+i+'">automático</button>':'')+'</div></td>'+
        '<td class="r">'+(it.materialId?'<span class="num">'+money(it.preco)+'</span>':'<input class="cs-preco num" type="number" min="0" step="0.01" value="'+(it.precoManual||'')+'" aria-label="Preço">')+'</td>'+
        '<td class="r num"><b>'+money(it.total)+'</b></td><td><button type="button" class="btn sm" data-action="custo-del" data-i="'+i+'" aria-label="Remover item">×</button></td></tr>';
    });
    h+='</tbody></table></div>';
  }
  if(semMat)h+='<p class="hint" style="color:var(--bad)">'+semMat+' material(is) do SketchUp sem matéria-prima: escolha na lista para entrar no custo. O sistema lembra a escolha.</p>';
  var v=Number(p.valor)||0,marg=v-c.total;
  if(c.horasTot>0&&!c.valorHora)h+='<p class="hint" style="color:var(--bad)">Há horas de mão de obra, mas o valor da hora está zerado: digite o valor da hora'+(S.precif?'':' (o padrão da empresa ainda não carregou)')+'.</p>';
  if(c.maoObra||c.materiais!==c.total)h+='<p class="small">Materiais <b class="num">'+money(c.materiais)+'</b> + mão de obra <b class="num">'+money(c.maoObra)+'</b> ('+n2((Number((c.horas||{}).producao)||0)+(Number((c.horas||{}).montagem)||0),1)+' h × '+money(c.valorHora)+')</p>';
  var comp=custoComposicao(c);
  h+=ambientesHTML(c,comp);
  h+='<div class="custo-res"><div><span class="small muted">Custo</span><b class="num">'+money(c.total)+'</b></div>'+
    '<div><span class="small muted">Valor do projeto</span><b class="num">'+(v?money(v):'—')+'</b></div>'+
    '<div><span class="small muted">Margem</span><b class="num '+(v&&marg<0?'down':'')+'">'+(v?money(marg)+' · '+n2(marg/v*100,1)+'%':'—')+'</b></div>'+
    precoSugeridoHTML(c,comp)+'</div>';
  // a faixa e o histórico ficam numa área só: chegando previsto com a janela aberta, custoAtualizaFaixa troca só essa área
  h+='<div id="custo-prev-area">'+custoPrevistoHTML(c)+custoHistoricoHTML()+'</div>';
  if(comp)h+=composicaoHTML(comp);
  box.innerHTML=h;
}
// quantas matérias-primas sem preço ou excluídas entram como R$ 0,00 (singular e plural)
function semPrecoTxt(n){return n===1?'1 matéria-prima sem preço ou excluída entra como R$ 0,00.':n+' matérias-primas sem preço ou excluídas entram como R$ 0,00.'}
// preço unitário com até 4 casas (0,8433 não pode parecer 0,8441 em 2 casas)
function precoTxt(v){return Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:4})}
function precoUnTxt(v,u){var un=u?(UNIDADES[u]||u):'';return (v==null?'sem preço':precoTxt(v))+(un&&v!=null?' por '+esc(un):'')}
// uma linha do aviso: o que mudou em cada matéria-prima do custo
function custoLinhaMudanca(x,fechando){
  var aviso=x.unidadeMudou?' A unidade mudou: confira a quantidade.':'',t;
  if(x.tipo==='excluida')t=x.antes==null?(x.zerado?'matéria-prima excluída do cadastro e sem preço salvo: está em R$ 0,00. Escolha outra.':'matéria-prima excluída do cadastro. O item usa o preço digitado à mão.'):'matéria-prima excluída do cadastro. O preço salvo foi mantido.';
  else if(x.tipo==='semPreco')t=fechando===true?'sem preço hoje: entra como R$ 0,00.':'sem preço hoje. O preço salvo foi mantido.';
  else if(x.antes!==x.agora)t=precoUnTxt(x.antes,x.unAntes)+' → '+precoUnTxt(x.agora,x.unAgora)+'.'+aviso;
  else if(x.unidadeMudou)t='a unidade mudou: confira a quantidade.';
  else t='o tamanho da chapa mudou.';
  return '<li>'+esc(x.nome)+': '+t+'</li>';
}
// avisos no alto do custo: projeto antigo, preços que mudaram no cadastro e a data dos preços guardados
function precosHTML(c){
  var SC=S.custo||{},lg=SC.legado;
  if(lg)return '<div class="banner warn" id="custo-precos"><span>Custo salvo'+(lg.em?' em '+esc(fmtDate(lg.em)):'')+': <b class="num">'+money(lg.salvo)+'</b>. Com os preços de hoje, na tela agora: <b class="num">'+money(c.total)+'</b>. Este projeto foi salvo antes de o sistema guardar o preço de cada item, por isso a tabela mostra os preços de hoje. '+(custoSemPreco(c)?semPrecoTxt(custoSemPreco(c))+' ':'')+'Nada muda se você não salvar.</span></div>';
  var mu=custoMudancas(c),L=mu.lista,temMudou=L.some(function(x){return x.tipo==='mudou'}),h='';
  if(L.length&&!SC.manter){
    var um=L.length===1&&L[0].tipo==='mudou'&&L[0].antes!==L[0].agora,titulo=L.length===1?(um?'O preço de '+esc(L[0].nome)+' mudou.':esc(L[0].nome)+' mudou no cadastro.'):L.length+' matérias-primas mudaram.';
    h+='<div class="banner warn" id="custo-precos"><div style="flex-basis:100%"><b>'+titulo+'</b><ul class="small">'+L.map(custoLinhaMudanca).join('')+'</ul>';
    if(temMudou)h+='<p class="small">Custo com os preços guardados: <b class="num">'+money(c.total)+'</b>. Com os preços de hoje: <b class="num">'+money(mu.total)+'</b> ('+(mu.diferenca>=0?'+':'')+money(mu.diferenca)+').</p><div class="actions"><button type="button" class="btn sm" data-action="custo-precos">Atualizar preços</button><button type="button" class="btn sm" data-action="custo-manter">Manter</button></div>';
    return h+'</div></div>';
  }
  var d=custoDatasPrecos(c);
  if(d)h+='<p class="small muted" id="custo-precos-em">Preços de '+esc(fmtDate(d.de))+(d.de!==d.ate?' a '+esc(fmtDate(d.ate)):'')+'.'+(temMudou&&SC.manter?' <button type="button" class="lnk" data-action="custo-precos">Atualizar preços</button>':'')+'</p>';
  return h;
}
function numCampo(v){var n=Number(v);return v==null||v===''||!isFinite(n)?'':String(n)}
function rtDoProjeto(c){return c.rt!=null?Number(c.rt)||0:0}
function custoComposicao(c){var q=S.precif;return q&&q.disponivel&&c.total>0?composicaoPreco(c.materiais,c.maoObra,q,rtDoProjeto(c)):null}
function vhHint(){var q=S.precif;return (q&&q.valorHora!=null?'Padrão da empresa: '+money(q.valorHora)+'. ':'Sem padrão da empresa. ')+(temPerm('fin.config')?'<button type="button" class="lnk" data-action="custo-vh-padrao">Usar este como padrão</button>':'')}
function ambientesHTML(c,comp){
  var L=custoPorAmbiente(c);if(!L)return '';
  var precos=comp?rateioPesos(Math.round(comp.preco*100),L.map(function(a){return a.custo})):null;
  return '<h3 class="cs-h">Por ambiente</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Ambiente</th><th class="r">Custo</th>'+(precos?'<th class="r">Preço sugerido</th>':'')+'</tr></thead><tbody>'+
    L.map(function(a,i){return '<tr><td>'+esc(a.nome)+'</td><td class="r num">'+money(a.custo)+'</td>'+(precos?'<td class="r num">'+money(precos[i]/100)+'</td>':'')+'</tr>'}).join('')+
    '</tbody></table></div><p class="hint">O ambiente vem da etiqueta (tag) das peças no SketchUp. "Geral" junta mão de obra, itens à mão e peças sem etiqueta.'+(precos?' O preço de cada ambiente é o preço sugerido repartido pelo custo.':'')+'</p>';
}
function composicaoHTML(r){
  var P=r.preco,pc=function(v){return P>0?n2(v/P*100,1)+'%':'—'},lin=function(t,v,expl){return '<tr><td>'+t+(expl?'<div class="small muted">'+expl+'</div>':'')+'</td><td class="r num">'+money(v)+'</td><td class="r small muted">'+pc(v)+'</td></tr>'};
  var h='<h3 class="cs-h">Para onde vai cada real do preço sugerido</h3><div class="tbl-wrap"><table class="tbl comp-t"><tbody>'+
    lin('Materiais',r.materiais,'Chapas, fitas, ferragens e itens da lista acima.')+
    (r.maoObra?lin('Mão de obra',r.maoObra,'Horas × valor da hora.'):'')+
    lin('Imposto (DAS do Simples)',r.das,n2(r.pct.das*100,2)+'% do preço, a alíquota efetiva do mês.')+
    (r.fixos||r.pct.fixos?lin('Despesas fixas',r.fixos,n2(r.pct.fixos*100,1)+'% do preço: aluguel, energia e outras contas fixas ÷ faturamento médio.'):'')+
    (r.rt?lin('RT do arquiteto',r.rt,n2(r.pct.rt*100,1)+'% do preço.'):'')+
    (r.comissao?lin('Comissão',r.comissao,n2(r.pct.comissao*100,1)+'% do preço.'):'')+
    (r.frete?lin('Frete',r.frete,n2(r.pct.frete*100,1)+'% do preço.'):'')+
    lin('Lucro',r.lucro,'O que sobra (margem de '+n2(r.margem*100,1)+'%).')+
    '<tr class="tot"><td>Preço sugerido</td><td class="r num">'+money(P)+'</td><td class="r small muted">100%</td></tr></tbody></table></div>'+
    '<p class="hint">Conta do preço: custo (materiais + mão de obra) ÷ (1 − soma das porcentagens). Cada porcentagem sai do preço de venda, por isso o imposto e as comissões batem com o que vai ser pago. O DAS é estimativa: confirme com o contador.</p>';
  return h;
}
// preço sugerido: pelo preço por dentro do Simples (módulo fiscal ligado, com DAS, despesas fixas, RT, comissão e margem) ou pelo multiplicador do custo
function precoSugeridoHTML(c,comp){
  var q=S.precif;
  if(q&&q.disponivel){
    var pc=function(x){return String(Math.round((Number(x)||0)*1000)/10)},cfg=temPerm('fin.config');
    var qf=Number(q.fixos)||0;
    var fixTxt=q.fixosInformado?'informado':(q.fixosAuto!=null?'automático':'sem contas fixas');
    return '<div><span class="small muted">Preço sugerido (Simples)</span><b class="num">'+(comp?money(comp.preco):'—')+'</b>'+
      (cfg?'<span class="small muted">DAS '+n2(q.aliquotaDas*100,2)+'% · despesas fixas <input id="cs-fix" type="number" min="0" max="60" step="0.5" value="'+(q.fixosInformado?pc(qf):'')+'" placeholder="'+pc(qf)+'" aria-label="Despesas fixas (%)" style="width:58px">% ('+fixTxt+') · margem <input id="cs-marg" type="number" min="0" max="80" step="0.5" value="'+pc(q.margem)+'" aria-label="Margem (%)" style="width:58px">% · comissão <input id="cs-com" type="number" min="0" max="50" step="0.5" value="'+pc(q.comissao)+'" aria-label="Comissão (%)" style="width:52px">%</span>':
        '<span class="small muted">DAS '+n2(q.aliquotaDas*100,2)+'% · despesas fixas '+n2(qf*100,1)+'% · margem '+n2(q.margem*100,1)+'% · comissão '+n2(q.comissao*100,1)+'% (quem cuida do financeiro muda)</span>')+
      (cfg&&!q.fixosInformado?'<span class="small muted">Despesas fixas em branco: '+(q.fixosAuto!=null?'média das contas "Despesa fixa" dos últimos meses'+(q.despesasFixasMes!=null?' ('+money(q.despesasFixasMes)+')':'')+' ÷ faturamento médio'+(q.faturamentoMedio!=null?' ('+money(q.faturamentoMedio)+')':''):'lance as contas fixas em Financeiro (tipo "Despesa fixa") ou informe a porcentagem')+'.</span>':'')+
      (q.avisoFixos?'<span class="small" style="color:var(--bad)">'+esc(q.avisoFixos)+'</span>':'')+
      (comp?'<span class="small muted">Mínimo para não ter prejuízo: '+money(comp.minimo)+'.</span>':'<span class="small" style="color:var(--bad)">As porcentagens juntas (com a RT) passam de 95% do preço.</span>')+'</div>';
  }
  return '<div><span class="small muted">Preço sugerido</span><b class="num">'+money(c.total*c.mult)+'</b>'+(q&&q.aviso&&modOn('fiscal')?'<span class="small muted">Sem o preço pelo Simples: '+esc(q.aviso)+'</span>':'')+'<label class="small muted">× <input id="cs-mult" type="number" min="1" step="0.1" value="'+c.mult+'" aria-label="Multiplicador do custo" style="width:64px"></label></div>';
}
// parâmetros do preço (e o valor da hora padrão): sem o módulo fiscal o preço sugerido segue no multiplicador
function precifCarregar(){
  S.precif=null;
  if(!window.KlNet||!window.KlNet.api)return;
  window.KlNet.api('GET','/api/financeiro/resumo').then(function(r){
    if(r.status!==200||!r.json.precificacao)return;
    var q=r.json.precificacao;if(!modOn('fiscal'))q.disponivel=false;
    S.precif=q;custoLe();precifDepois();
  },function(){});
}
function precifDepois(){var hh=$('#cs-vh-hint');if(hh)hh.innerHTML=vhHint();custoDesenha()}
function precifSalvar(extra){
  if(!S.precif)return;
  var o={frete:S.precif.frete||0};
  if($('#cs-marg')){var m=num($('#cs-marg').value),k=num($('#cs-com').value);if(m==null||k==null)return;o.margem=m/100;o.comissao=k/100}
  if($('#cs-fix')){var fx=num($('#cs-fix').value);o.fixos=fx==null?null:fx/100}
  if(extra)Object.keys(extra).forEach(function(k){o[k]=extra[k]});
  cobrApi('POST','/api/financeiro/config',{precificacao:o}).then(function(r){if(r&&r.precificacao){var q=r.precificacao;if(!modOn('fiscal'))q.disponivel=false;S.precif=q;custoLe();precifDepois();if(extra&&extra.valorHora!=null)toast('Valor da hora padrão: '+money(extra.valorHora)+'.')}else custoDesenha()});
}
// o rascunho do custo (o que a pessoa digita ou escolhe): a lista compara com o que havia ao abrir a janela
function custoRascunho(c){
  // o preço salvo de cada item (preço, unidade e tamanho da chapa): "Atualizar preços" sem salvar conta como alteração
  return JSON.stringify({itens:(c.itens||[]).map(function(i){var f=i.precoSalvo;return [i.desc,i.materialId,i.qtd,i.qtdManual,i.precoManual,f?[f.preco,f.unidade,f.comprimentoChapa,f.larguraChapa]:null]}),perda:c.perda,folga:c.folga,mult:c.mult,horas:c.horas,rt:c.rt,arquivo:c.arquivo||null});
}
function custoLe(){
  var c=S.custo&&S.custo.c;if(!c)return;
  c.perda=num($('#cs-perda').value)||0;c.folga=num($('#cs-folga').value)||0;
  var mu=$('#cs-mult');if(mu)c.mult=num(mu.value)||c.mult;
  if($('#cs-hp')){
    var hp=num($('#cs-hp').value),hm=num($('#cs-hm').value),vh=num($('#cs-vh').value),rt=num($('#cs-rt').value);
    c.horas=hp==null&&hm==null&&vh==null?null:{producao:hp!=null&&hp>0?hp:0,montagem:hm!=null&&hm>0?hm:0,valorHora:vh!=null&&vh>=0?vh:null};
    c.rt=rt==null?null:Math.min(Math.max(rt,0),50)/100;
  }
}
async function subCusto(f){
  if(!S.custo)return false;
  if(S.custo.troca){custoAvisoTroca();return false}
  if(S.custo.fechar){toast('Feche ou volte do previsto antes de salvar o custo.',true);return false}
  custoLe();
  var c=custoCalc(S.custo.c),pid=S.custo.pid;
  if(c.horasTot>0&&!c.valorHora){toast('Há horas de mão de obra sem valor da hora. Digite o valor da hora'+(S.precif?'':' ou espere o padrão da empresa carregar')+'.',true);return false}
  // projeto salvo antes dos preços guardados: salvar troca o custo salvo pelo de hoje, e a pessoa confirma
  var lg=S.custo.legado,semAgora=custoSemPreco(c);
  if(lg&&Math.round(c.total*100)!==Math.round(lg.salvo*100)&&!window.confirm('O custo salvo deste projeto é '+money(lg.salvo)+'. Salvar agora muda para '+money(c.total)+', com os preços de hoje. '+(semAgora?semPrecoTxt(semAgora)+' ':'')+'Salvar?'))return false;
  var guarda=custoGuarda(c);
  custoLembraNomes(c);
  var ok=await save(function(){return db.doc('projetos/'+pid).update({custo:guarda})},'Custo salvo: '+money(c.total)+'.');
  if(ok)S.custo=null;
  return ok;
}
async function oclImporta(file){
  try{
    var r=lerOpenCutList(await textoDoArquivo(file)),c=S.custo.c,novos=oclItens(r,c),arq={nome:file.name,em:todayISO(),linhas:r.linhas};
    if(!c.itens.some(function(i){return i.origem==='ocl'})){
      // o custo não tem itens do OpenCutList: entra direto, como antes
      S.custo.troca=null;
      c.itens=c.itens.filter(function(i){return i.origem!=='ocl'}).concat(novos);
      c.arquivo=arq;
      custoDesenha();toast(r.linhas+' peças lidas, '+r.grupos.length+' materiais.');
      return;
    }
    // o custo já tem itens do OpenCutList: o painel mostra o que muda; só Trocar aplica (outro CSV substitui este)
    S.custo.troca={itens:novos,arquivo:arq};
    custoLe();custoDesenha();
    var box=$('#custo-troca');if(box)box.scrollIntoView({block:'nearest'});
  }catch(e){toast(e.message||'Não consegui ler o CSV.',true)}
}
// painel "Trocar o orçamento importado?": o que muda antes de confirmar (na tela, no lugar da tabela)
function trocaUnPl(un,q){var p={chapa:'chapas',unidade:'unidades',metro:'metros',par:'pares',caixa:'caixas',litro:'litros'};return q===1||!p[un]?un:p[un]}
function trocaQtdTxt(q,un){return n2(q,Math.round(q)===q?0:2)+(un?' '+esc(trocaUnPl(un,q)):'')}
function trocaSinal(v){return (v>=0?'+':'-')+money(Math.abs(v))}
function trocaHTML(c){
  var t=S.custo.troca,m=custoComparaImporta(c,t.itens),ab=c.arquivo&&c.arquivo.nome,lg=S.custo.legado,
    lista=function(tit,L,f){return L.length?'<p class="small"><b>'+tit+'</b></p><ul class="small">'+L.map(function(x){return '<li>'+f(x)+'</li>'}).join('')+'</ul>':''},
    sp=function(x){return x.semPreco?' · sem preço: entra como R$ 0,00':''};
  return '<div class="banner warn" id="custo-troca" style="overflow-wrap:anywhere"><div style="flex-basis:100%"><b>Trocar o orçamento importado?</b>'+
    '<p class="small">'+(ab?'Arquivo atual: <b>'+esc(ab)+'</b>. ':'Ainda sem arquivo. ')+'Novo: <b>'+esc(t.arquivo.nome)+'</b> ('+t.arquivo.linhas+(t.arquivo.linhas===1?' peça lida':' peças lidas')+').</p>'+
    (lg?'<p>Custo na tela, com os preços de hoje: <b class="num">'+money(m.antes)+'</b> → <b class="num">'+money(m.depois)+'</b> ('+trocaSinal(m.diferenca)+')</p>'+
      '<p class="small">Custo salvo deste projeto: <b class="num">'+money(lg.salvo)+'</b>.</p>':
      '<p>Custo antes <b class="num">'+money(m.antes)+'</b> → depois <b class="num">'+money(m.depois)+'</b> ('+trocaSinal(m.diferenca)+')</p>')+
    '<p class="small">Diferença por quantidade: <b class="num">'+trocaSinal(m.porQtd)+'</b></p>'+
    '<p class="small">Diferença por preço: <b class="num">'+trocaSinal(m.porPreco)+'</b>'+(m.porPreco===0&&!lg&&c.precosEm?' (os preços guardados foram mantidos)':'')+'</p>'+
    lista('Entraram',m.entraram,function(x){return esc(x.nome)+': '+trocaQtdTxt(x.qtdDepois,x.un)+', '+trocaSinal(x.totalDepois)+sp(x)})+
    lista('Saíram',m.sairam,function(x){return esc(x.nome)+': '+trocaQtdTxt(x.qtdAntes,x.un)+', '+trocaSinal(-x.totalAntes)})+
    lista('Mudaram',m.mudaram,function(x){var q=x.qtdAntes===x.qtdDepois?trocaQtdTxt(x.qtdDepois,x.un):trocaQtdTxt(x.qtdAntes,x.un)+' → '+trocaQtdTxt(x.qtdDepois,x.un);return esc(x.nome)+': '+q+', '+trocaSinal(x.totalDepois-x.totalAntes)+sp(x)})+
    (m.iguais?'<p class="small muted">'+m.iguais+(m.iguais===1?' material sem mudança.':' materiais sem mudança.')+'</p>':'')+
    (m.qtdManual?'<p class="small">'+(m.qtdManual===1?'1 quantidade digitada à mão será descartada.':m.qtdManual+' quantidades digitadas à mão serão descartadas.')+'</p>':'')+
    '<p class="small muted">Itens à mão e mão de obra não mudam.</p>'+
    (previstoAtual(S.custo.pid)?'<p class="small">O previsto fechado ('+money(previstoAtual(S.custo.pid).total)+') não muda. Depois de trocar, feche outro.</p>':'')+
    '<div class="actions"><button type="button" class="btn primary" id="custo-troca-sim" data-action="custo-troca-sim">Trocar</button><button type="button" class="btn" id="custo-troca-nao" data-action="custo-troca-nao">Manter o atual</button></div>'+
    '</div></div>';
}
// com a troca pendente, nada é salvo nem acrescentado: o aviso some sozinho e a tela vai até o painel
function custoAvisoTroca(){toast('Primeiro escolha: Trocar ou Manter o atual.');var b=$('#custo-troca');if(b)b.scrollIntoView({block:'nearest'})}
// Trocar: os itens do arquivo novo entram no lugar dos do OpenCutList; o custo só é gravado ao salvar
function custoTroca(){
  var t=S.custo.troca;custoLe();
  var c=S.custo.c;c.itens=c.itens.filter(function(i){return i.origem!=='ocl'}).concat(t.itens);c.arquivo=t.arquivo;
  S.custo.troca=null;custoDesenha();toast(t.arquivo.linhas+' peças lidas, '+t.itens.length+' materiais.');
}
function custoCancelaTroca(){S.custo.troca=null;custoDesenha();toast('Nada foi trocado.')}

