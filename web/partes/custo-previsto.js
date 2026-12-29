/* ----- custo previsto fechado (contrato PR 4, parte B): a tela manda o que a pessoa viu; o servidor refaz a conta e confere ----- */
// os previstos do projeto, do mais novo para o mais antigo
function previstosDo(pid){return (S.custosPrevistos||[]).filter(function(x){return x&&x.projetoId===pid}).sort(function(a,b){return (Number(b.n)||0)-(Number(a.n)||0)})}
// o previsto atual: o que não foi substituído por outro (o de maior n)
function previstoAtual(pid){return previstosDo(pid).filter(function(x){return x.substituidoPor==null})[0]||null}
// fechar agora gravaria o custo antes das alterações do projeto que ainda estão na fila: avisa e não envia
function custoPendenteAviso(pid){
  var k=window.KlNet;if(!k||typeof k.pendente!=='function'||!k.pendente('projetos',pid))return false;
  toast('Aguarde: ainda há alterações deste projeto sendo enviadas. Veja o indicador de conexão.');
  if(typeof k.agora==='function')k.agora();
  return true;
}
// sem conexão (ou sem sessão) só quando o shim diz isso; sem o shim, a tela trata como ligada
function custoSemRede(){var k=window.KlNet;return !!(k&&typeof k.online==='function'&&!k.online())}
// data e hora de um fechamento, na hora local do aparelho (14h10)
function custoQuandoTxt(iso){var d=new Date(iso);if(isNaN(d.getTime()))return '—';return pad(d.getDate())+'/'+pad(d.getMonth()+1)+'/'+d.getFullYear()+' às '+pad(d.getHours())+'h'+pad(d.getMinutes())}
function custoDataTxt(iso){var d=new Date(iso);if(isNaN(d.getTime()))return '—';return pad(d.getDate())+'/'+pad(d.getMonth()+1)+'/'+d.getFullYear()}
// alguma matéria-prima do custo mudou de preço no cadastro?
function custoPrecoMudou(c){return custoCompara(c).some(function(x){return x.tipo==='mudou'})}
// o desenho guardado do Axiordos é outro que o do previsto?
function custoDesenhoMudou(pid,prev){var ax=axDoc(pid),atual=(ax&&ax.atual)||null,antes=(prev&&prev.desenho&&prev.desenho.versao)||null;return atual!==antes}
// aviso no alto do painel (txt já está em HTML seguro: passe por esc() o que vem de dado)
function custoAvisoHTML(txt){return '<div class="banner warn" id="custo-fechar-aviso" role="alert" style="overflow-wrap:anywhere"><span>'+txt+'</span></div>'}
// um aviso novo no painel de fechar: a tela vai até ele na próxima vez que desenha o painel
function custoAvisoNovo(F,txt){F.aviso=custoAvisoHTML(txt);F.novoAviso=true}
// o painel de fechar: ao abrir, a tela vai até o painel; a cada aviso novo, vai até o aviso
function custoRolaFechar(){
  var F=S.custo&&S.custo.fechar;if(!F)return;
  var alvo=F.novoAviso?'#custo-fechar-aviso':(F.rolar?'#custo-fechar':'');
  F.novoAviso=false;F.rolar=false;
  var el=alvo?$(alvo):null;if(el)el.scrollIntoView({block:'nearest'});
}
// o custo de cada matéria-prima do SketchUp: lembra o nome na matéria-prima escolhida (o salvar e o fechar gravam igual)
function custoLembraNomes(c){
  c.itens.forEach(function(i){
    if(i.origem!=='ocl'||!i.materialId||!i.nomeSk)return;var m=matById(i.materialId);if(!m)return;
    var ns=m.nomesSketchup||[];if(ns.some(function(x){return normaliza(x)===normaliza(i.nomeSk)}))return;
    db.doc('materiais/'+m.id).update({nomesSketchup:ns.concat([i.nomeSk])});m.nomesSketchup=ns.concat([i.nomeSk]);
  });
}
// faixa logo depois do resultado: o previsto fechado e se o rascunho está diferente dele
function custoPrevistoHTML(c){
  var pid=S.custo.pid,prev=previstoAtual(pid),pode=temPerm('proj.custo')&&S.canWrite,off=custoSemRede(),p=projById(pid)||{},
    difere=prev?custoDifere(S.custo.c,prev):false,
    h='<div class="banner" id="custo-previsto" style="overflow-wrap:anywhere"><div style="flex-basis:100%">';
  if(!prev)h+='<p>Custo previsto ainda não fechado.</p>';
  else{
    h+='<p>Previsto fechado em '+custoQuandoTxt(prev.fechadoEm)+(prev.fechadoPor?' por '+esc(prev.fechadoPor):'')+': <b class="num">'+money(prev.total)+'</b></p>';
    if(difere)h+='<p>Há alterações não fechadas: <b class="num">'+money(c.total)+'</b> (previsto: <b class="num">'+money(prev.total)+'</b>)</p>';
    if(custoDesenhoMudou(pid,prev))h+='<p class="small">O desenho mudou depois deste previsto.</p>';
  }
  if(pode&&(!prev||difere)){
    var rot=custoPrecoMudou(c)?'Atualizar preços e fechar':(prev?'Fechar novo previsto':'Fechar custo previsto');
    h+='<div class="actions"><button type="button" class="btn" id="custo-fechar-btn" data-action="custo-fechar"'+(off?' disabled':'')+'>'+rot+'</button></div>'+
      '<p class="small muted" id="custo-off"'+(off?'':' hidden')+'>Precisa de internet para fechar.</p>';
  }
  // a lista sai do previsto fechado: sem previsto, a faixa só diz o que falta
  if(prev)h+='<div class="actions"><button type="button" class="btn" data-action="lista-compras" data-id="'+esc(pid)+'" data-de="custo">Lista de compras</button></div>';
  else h+='<p class="small muted">Feche o custo previsto para gerar a lista de compras.</p>';
  return h+'</div></div>';
}
// o histórico do previsto: um <details> por fechamento, do mais novo para o mais antigo, só para leitura
// o que estava aberto fica em S.custo.hist (lido do quadro antes de cada redesenho) e volta aberto
function custoHistLembra(){
  var d=$('#custo-hist');if(!d||!S.custo)return;
  S.custo.hist={aberto:d.open,ids:Array.prototype.filter.call(d.querySelectorAll('details[data-id]'),function(x){return x.open}).map(function(x){return x.getAttribute('data-id')})};
}
function custoHistoricoHTML(){
  var L=previstosDo(S.custo.pid);if(!L.length)return '';
  var H=S.custo.hist||{aberto:false,ids:[]};
  return '<details id="custo-hist" class="cs-hist" style="margin-top:12px;overflow-wrap:anywhere"'+(H.aberto?' open':'')+'><summary>Histórico do previsto ('+L.length+')</summary>'+
    L.map(function(x){return custoFechamentoHTML(x,(H.ids||[]).indexOf(x.id)>=0)}).join('')+'</details>';
}
// um fechamento do histórico: quem, quando, total, motivo, diferença para o anterior e a conta (só leitura)
function custoFechamentoHTML(x,aberto){
  var ant=x.substitui?(S.custosPrevistos||[]).find(function(y){return y&&y.id===x.substitui}):null,
    ns=function(v){return v==null?'—':esc(String(v))},
    mo=x.maoObra||{},inc=x.incompleto||{},
    // o servidor conta itens sem preço; a tela conta as matérias-primas distintas delas
    nSem=custoSemPrecoDistintas((x.itens||[]).filter(function(it){return it.precoOrigem==='sem'}).map(function(it){return it.materialId})),
    h='<details class="cs-prev" data-id="'+esc(x.id)+'" style="margin:8px 0"'+(aberto?' open':'')+'><summary>Previsto nº '+ns(x.n)+' · '+custoQuandoTxt(x.fechadoEm)+(x.fechadoPor?' por '+esc(x.fechadoPor):'')+' · <b class="num">'+money(x.total)+'</b></summary>';
  h+='<p class="small">'+(x.motivo?'Motivo: '+esc(x.motivo):(ant?'Sem motivo.':'Primeiro previsto deste projeto.'))+'</p>';
  if(ant)h+='<p class="small">Diferença para o anterior ('+money(ant.total)+'): <b class="num">'+trocaSinal((Math.round(Number(x.total)*100)-Math.round(Number(ant.total)*100))/100)+'</b></p>';
  h+='<p class="small">Materiais <b class="num">'+money(x.materiais)+'</b>'+(mo.total?' + mão de obra <b class="num">'+money(mo.total)+'</b> ('+n2(Number(mo.horas)||0,1)+' h × '+money(mo.valorHora||0)+')':'')+'. Perda no corte '+ns(x.perda)+'%, folga da fita '+ns(x.folga)+'%.</p>';
  h+='<p class="small">'+(x.arquivo&&x.arquivo.nome?'Arquivo do orçamento: '+esc(x.arquivo.nome)+(x.arquivo.linhas?' ('+ns(x.arquivo.linhas)+' peças)':''):'Sem arquivo importado.')+'</p>';
  h+='<p class="small">'+(x.desenho&&x.desenho.enviadoEm?'Desenho do Axiordos: versão enviada em '+custoDataTxt(x.desenho.enviadoEm)+'.':'Sem desenho do Axiordos.')+'</p>';
  if(inc.semMateria||nSem)h+='<p class="small" style="color:var(--bad)">'+(inc.semMateria?ns(inc.semMateria)+(inc.semMateria===1?' item do desenho sem matéria-prima':' itens do desenho sem matéria-prima')+'. ':'')+(nSem?ns(nSem)+(nSem===1?' matéria-prima sem preço':' matérias-primas sem preço')+'.':'')+'</p>';
  h+='<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Item</th><th>Matéria-prima</th><th class="r">Qtd</th><th class="r">Preço</th><th class="r">Total</th></tr></thead><tbody>'+
    (x.itens||[]).map(function(it){
      var mat=it.materialId?(it.material?esc(it.material):'matéria-prima excluída'):(it.origem==='ocl'?'<span style="color:var(--bad)">sem matéria-prima</span>':'à mão'),
        pr=it.precoOrigem==='sem'?'<span style="color:var(--bad)">sem preço</span>':'<span class="num">'+precoTxt(it.preco)+'</span>';
      return '<tr><td>'+esc(it.desc||'')+'</td><td>'+mat+'</td><td class="r num">'+n2(Number(it.qtd)||0,3)+' '+esc(trocaUnPl(UNIDADES[it.un]||it.un||'',Number(it.qtd)))+'</td><td class="r">'+pr+'</td><td class="r num"><b>'+money(it.total)+'</b></td></tr>';
    }).join('')+'</tbody></table></div></details>';
  return h;
}
// o painel de fechar no lugar da tabela: o total, o antes e o depois, o motivo e o desenho que vai junto
function custoFecharHTML(c){
  var SC=S.custo,F=SC.fechar,cn=F.conta,pid=SC.pid,prev=F.prevVisto?(S.custosPrevistos||[]).filter(function(x){return x&&x.id===F.prevVisto})[0]||null:null,ax=axDoc(pid)||{},
    vers=Array.isArray(ax.versoes)?ax.versoes:[],
    atualV=ax.atual?vers.find(function(v){return v&&v.id===ax.atual}):null,
    par=ax.atual?vers.filter(function(v){return v&&v.id!==ax.atual&&v.paralela===true}):[],
    h=F.aviso||'',dd=atualV?new Date(atualV.enviadoEm):null,
    rotulo=F.enviando?'Fechando…':(F.espera?'Atualizando…':'Fechar previsto');
  h+='<div id="custo-fechar" style="overflow-wrap:anywhere"><h3>'+(prev?'Fechar novo previsto?':'Fechar o custo previsto?')+'</h3>'+
    '<div class="custo-res"><div><span class="small muted">Total do previsto</span><b class="num">'+money(cn.depois)+'</b></div></div>'+
    '<p class="small">Materiais <b class="num">'+money(cn.materiais)+'</b>'+(cn.maoObra?' + mão de obra <b class="num">'+money(cn.maoObra)+'</b> ('+n2(cn.horasTot,1)+' h × '+money(cn.valorHora)+')':'')+'</p>';
  var lg=SC.legado,mudou=Math.round(cn.antes*100)!==Math.round(cn.depois*100);
  // projeto antigo: o salvo contra o de hoje (o custo na tela não é o que foi salvo)
  if(lg)h+='<p>Custo salvo: <b class="num">'+money(lg.salvo)+'</b> → com os preços de hoje: <b class="num">'+money(cn.depois)+'</b> ('+trocaSinal(Math.round(cn.depois*100)/100-Math.round(Number(lg.salvo)*100)/100)+')</p>'+
    '<p class="small">Este custo foi salvo antes de o sistema guardar os preços.</p>';
  else if(mudou)h+='<p>Custo na tela <b class="num">'+money(cn.antes)+'</b> → com os preços de hoje <b class="num">'+money(cn.depois)+'</b> ('+trocaSinal(Math.round(cn.depois*100)/100-Math.round(cn.antes*100)/100)+')</p>';
  if(mudou){var L=custoCompara(c);if(L.length)h+='<ul class="small">'+L.map(function(x){return custoLinhaMudanca(x,true)}).join('')+'</ul>';}
  // o anterior é o que a pessoa viu ao abrir (F.prevVisto), não o atual ao vivo; o motivo aparece por ele
  if(F.prevVisto){
    var dif=prev?(Math.round(cn.depois*100)-Math.round(Number(prev.total)*100))/100:0;
    h+=(prev?'<p>Previsto atual: <b class="num">'+money(prev.total)+'</b> → novo: <b class="num">'+money(cn.depois)+'</b> ('+trocaSinal(dif)+')</p>':'')+
      fld('cs-motivo','Motivo','<input id="cs-motivo" type="text" maxlength="200" value="'+esc(F.motivo||'')+'">');
  }
  if(cn.semMateria)h+='<p class="small" style="color:var(--bad)">'+(cn.semMateria===1?'1 item do desenho sem matéria-prima entra como R$ 0,00.':cn.semMateria+' itens do desenho sem matéria-prima entram como R$ 0,00.')+'</p>';
  if(cn.semPreco)h+='<p class="small" style="color:var(--bad)">'+semPrecoTxt(cn.semPreco)+'</p>';
  if(cn.semMateria||cn.semPreco)h+='<p class="small">Pode fechar assim: ficam marcados como incompletos.</p>';
  if(atualV){
    h+='<p class="small">Desenho guardado junto: versão enviada em '+custoDataTxt(atualV.enviadoEm)+'.</p>';
    if(!isNaN(dd.getTime())&&c.arquivo&&c.arquivo.em&&toISO(dd)>c.arquivo.em)h+='<p class="small">O desenho é mais novo que o orçamento importado.</p>';
  }else h+='<p class="small">Não há desenho do Axiordos guardado.</p>';
  if(par.length)h+='<p class="small">Há versões do desenho esperando escolha.</p>';
  h+='<p class="small muted">Depois de fechado, este valor não muda quando chegar nota nova.</p><div class="actions">';
  if(F.abrir)h+='<button type="button" class="btn primary" data-action="custo" data-id="'+esc(pid)+'">Abrir de novo</button>';
  else h+='<button type="button" class="btn primary" id="custo-fechar-sim" data-action="custo-fechar-sim"'+((F.enviando||F.espera)?' disabled':'')+'>'+rotulo+'</button>';
  return h+'<button type="button" class="btn" id="custo-fechar-nao" data-action="custo-fechar-nao"'+(F.enviando?' disabled':'')+'>Voltar</button></div></div>';
}
// quantas matérias-primas distintas (materialId) estão sem preço; ids vazios não contam
function custoSemPrecoDistintas(ids){
  var s={};ids.forEach(function(id){if(id)s[id]=true});return Object.keys(s).length;
}
// chegou previsto com a janela aberta e sem o painel de fechar: troca só a faixa e o histórico, a tabela fica como está
function custoAtualizaFaixa(){
  var area=$('#custo-prev-area');if(!area||!S.custo||S.custo.fechar)return;
  custoLe();custoHistLembra();
  area.innerHTML=custoPrevistoHTML(custoCalc(S.custo.c))+custoHistoricoHTML();
}
// liga e desliga o que fica fora da caixa do custo enquanto o painel de fechar está aberto (o motivo fica livre)
function custoTravaCampos(t){
  var f=$('#custo-form'),box=$('#custo-box');if(!f||!box)return;
  Array.prototype.forEach.call(f.querySelectorAll('input,select,button[data-action="custo-add"],button[data-action="custo-vh-padrao"],button[type="submit"]'),function(el){
    if(!box.contains(el))el.disabled=!!t;
  });
  // o Cancelar do modal fica desligado só durante o envio do fechamento
  var cn=f.querySelector('button[data-action="close-modal"]');if(cn)cn.disabled=!!(S.custo&&S.custo.fechar&&S.custo.fechar.enviando);
}
// a conexão voltou ou caiu: só o botão da faixa e a dica mudam (sem redesenhar a tabela)
function custoConexao(){
  var b=$('#custo-fechar-btn'),hint=$('#custo-off');if(!b)return;
  var off=custoSemRede();b.disabled=off;if(hint)hint.hidden=!off;
}
// o clique em Fechar: confere a troca pendente, as horas, as matérias-primas excluídas e se há o que fechar
function custoIniciaFechar(){
  var SC=S.custo;
  if(SC.troca){custoAvisoTroca();return}
  if(SC.fechar)return;
  if(custoPendenteAviso(SC.pid))return;
  var p=projById(SC.pid);if(p&&JSON.stringify(p.custo||null)===SC.base)SC.v=Number(p.v)||0;
  custoLe();
  var c=custoCalc(SC.c);
  if(c.horasTot>0&&!c.valorHora){toast('Há horas de mão de obra sem valor da hora. Digite o valor da hora'+(S.precif?'':' ou espere o padrão da empresa carregar')+'.',true);return}
  var conta=custoFecharConta(SC.c);
  if(conta.excluidas.length){toast('Escolha outra matéria-prima para: '+conta.excluidas.join(', ')+'.',true);return}
  if(!conta.visto.itens.length&&!(conta.horasTot>0)){toast('Não há nada para fechar.',true);return}
  var atual=previstoAtual(SC.pid);
  SC.fechar={sc:SC,conta:conta,chave:window.KlNet.novaChave(),prevVisto:atual?atual.id:'',motivo:'',aviso:'',espera:false,abrir:false,enviando:false,t:null,rolar:true,novoAviso:false};
  custoDesenha();
}
// Voltar: o painel some e a tabela volta, com o que a pessoa digitou
function custoCancelaFechar(){
  if(!S.custo||!S.custo.fechar)return;
  clearTimeout(S.custo.fechar.t);S.custo.fechar=null;custoDesenha();
}
// Fechar previsto: manda o que a pessoa viu; o servidor refaz a conta e confere (a chave é a mesma até a resposta chegar)
function custoConfirmaFechar(){
  var SC=S.custo,F=SC&&SC.fechar;
  if(!F||F.enviando||F.espera)return;
  if(custoPendenteAviso(SC.pid))return;
  var mo=$('#cs-motivo');if(mo)F.motivo=mo.value;
  var motivo=String(F.motivo||'').trim();
  if(F.prevVisto&&!motivo){toast('Diga o motivo de fechar outro previsto.',true);var f=$('#cs-motivo');if(f)f.focus();return}
  if(!window.KlNet||typeof window.KlNet.api!=='function'){toast('Recurso indisponível nesta tela.',true);return}
  F.enviando=true;F.aviso='';custoDesenha();
  window.KlNet.api('POST','/api/custo/fechar',{projetoId:SC.pid,chave:F.chave,v:SC.v,previstoVisto:F.prevVisto||'',visto:F.conta.visto,motivo:motivo,custo:F.conta.custo})
    .then(function(r){custoRespostaFechar(F,r)},function(){custoRespostaFechar(F,null)});
}
// a resposta do servidor: 200 grava o previsto; 409 numeros mostra o que mudou; 409 versao ou previsto espera o projeto chegar
function custoRespostaFechar(F,r){
  F.enviando=false;
  // o motivo digitado até agora sobrevive à resposta (o redesenho do painel não o perde)
  var moT=$('#cs-motivo');if(moT&&S.custo&&S.custo.fechar===F)F.motivo=moT.value;
  var SC=S.custo,mesma=!!(SC&&F.sc===SC&&$('#custo-box')),painel=mesma&&SC.fechar===F,j=r&&r.json,st=r?r.status:0,cod=j&&j.erro;
  if(st===200&&j&&j.previsto){
    var novo=j.previsto;novo.id=j.id;
    var L=(S.custosPrevistos||[]).filter(function(x){return x.id!==novo.id});
    L.forEach(function(x){if(F.prevVisto&&x.id===F.prevVisto)x.substituidoPor=novo.id});
    L.push(novo);S.custosPrevistos=L;
    custoLembraNomes(F.conta.custo);
    if(window.KlNet)window.KlNet.agora();
    toast('Custo previsto fechado: '+money(novo.total)+'.');
    if(painel){S.custo=null;closeModal();render()}
    else if(mesma&&!SC.fechar)custoDesenha();
    return;
  }
  if(st===409&&cod==='numeros'&&j.calculado){
    if(!painel){toast('O previsto não foi fechado.',true);return}
    var calc=j.calculado,cn=F.conta,velho=cn.visto.itens,antes=cn.visto.total,mud=[];
    var novos=(calc.itens||[]).map(function(x){return {qtd:x.qtd,preco:x.preco,desc:x.desc}});
    if(velho.length===novos.length)novos.forEach(function(x,i){
      var a=velho[i],pa=[];
      if(Math.round(a.qtd*1000)!==Math.round(x.qtd*1000))pa.push('quantidade '+n2(a.qtd,3)+' → '+n2(x.qtd,3));
      if(Math.round(a.preco*10000)!==Math.round(x.preco*10000))pa.push('preço '+precoTxt(a.preco)+' → '+precoTxt(x.preco));
      if(pa.length)mud.push('<li>'+esc(x.desc)+': '+esc(pa.join(', '))+'</li>');
    });
    // os números são os do servidor: a tela não recalcula, senão a confirmação nunca fecha
    cn.visto={total:calc.total,itens:novos.map(function(x){return {qtd:x.qtd,preco:x.preco}})};
    cn.depois=calc.total;cn.materiais=calc.materiais;cn.maoObra=calc.maoObra.total;cn.horasTot=calc.maoObra.horas;cn.valorHora=calc.maoObra.valorHora;
    cn.semMateria=calc.incompleto.semMateria;
    // o resumo do servidor não traz a matéria-prima de cada item: a do custo enviado, na mesma ordem
    cn.semPreco=custoSemPrecoDistintas((calc.itens||[]).map(function(x,i){var ci=cn.custo.itens[i];return x.precoOrigem==='sem'&&ci?ci.materialId:null}));
    custoAvisoNovo(F,'Os números mudaram enquanto você olhava: <b class="num">'+money(antes)+'</b> → <b class="num">'+money(calc.total)+'</b>. Confira e confirme de novo.'+(mud.length?'<ul class="small">'+mud.join('')+'</ul>':''));
    F.chave=window.KlNet.novaChave();
    custoDesenha();return;
  }
  if(st===409&&(cod==='versao'||cod==='previsto')){
    if(!painel){toast('O previsto não foi fechado.',true);return}
    F.espera=true;custoAvisoNovo(F,esc(j.mensagem||'O projeto mudou. Confira e feche de novo.'));
    clearTimeout(F.t);F.t=setTimeout(function(){if(F.espera&&S.custo&&S.custo.fechar===F){F.espera=false;custoAvisoNovo(F,esc('Não consegui atualizar o projeto. Tente de novo.'));custoDesenha()}},8000);
    custoDesenha();
    if(window.KlNet)window.KlNet.agora();
    custoSincronizou();
    return;
  }
  if(st>=400&&st<500){
    // recusa: a chave muda só em 400, 409 e 422; nas outras respostas a mesma chave segue
    if(!painel){toast('O previsto não foi fechado.',true);return}
    if(st===400||st===409||st===422)F.chave=window.KlNet.novaChave();
    custoAvisoNovo(F,esc((j&&j.mensagem)||'Não foi possível fechar o custo. Confira e tente de novo.'));custoDesenha();
    return;
  }
  // sem resposta ou 5xx: a mesma chave, para o servidor não gravar duas vezes
  if(!painel){toast('Não deu para confirmar se o previsto foi fechado. Abra o custo e confira.',true);return}
  custoAvisoNovo(F,esc('Sem resposta do servidor. Clique de novo: não fecha duas vezes.'));custoDesenha();
}
// chegou projeto ou previsto novo enquanto o fechamento espera: adota a versão nova se o custo do projeto é o mesmo que a pessoa viu
function custoSincronizou(){
  var SC=S.custo,F=SC&&SC.fechar;
  if(!F||!F.espera)return;
  var p=projById(SC.pid);if(!p)return;
  var v=Number(p.v)||0,at=previstoAtual(SC.pid),atId=at?at.id:'',antes=F.prevVisto||'';
  if(v===SC.v&&atId===antes)return;
  F.espera=false;clearTimeout(F.t);
  if(JSON.stringify(p.custo||null)!==SC.base){
    F.abrir=true;custoAvisoNovo(F,esc('O custo deste projeto mudou no servidor. Abra de novo para ver; o que você mudou aqui não foi salvo.'));
  }else{
    var mudouPrev=atId!==antes;
    SC.v=v;F.prevVisto=atId;F.chave=window.KlNet.novaChave();
    custoAvisoNovo(F,esc(mudouPrev?'Outra pessoa fechou um previsto enquanto você olhava. Confira e confirme de novo.':'O projeto mudou em outro ponto. Confira e confirme de novo.'));
  }
  custoDesenha();
}

