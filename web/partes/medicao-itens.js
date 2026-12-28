// ---------- itens da medição: diagonais, obstáculos, escolhas (contrato M4a, pontos 3, 4, 7, 8, 9 e 10) ----------
var MED_FOCO_NOVO={altura:'comp',nota:'texto',obstaculo:'desc',vao:'parede',ponto:'tipo'};
// há rascunho neste item: o cartão continua na tela até a pessoa resolver
function medTemRasc(id){var r=(S.med&&S.med.rasc)||{};return Object.keys(r).some(function(x){return x.indexOf(id+'.')===0})}
// tipo do item: o da cópia (mesmo apagado) ou o da escolha que ainda não nasceu
function medTipoDe(id){var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,it=c&&c[id];if(it&&typeof it==='object'&&it.tipo!==undefined&&it.tipo!==null&&it.tipo!=='')return it.tipo;return m&&m.tipos?m.tipos[id]:undefined}
// escolha: se o valor não está na lista (dado de outra versão), a opção entra com o próprio valor, para não ser trocada em silêncio
function medSelPoe(sel,valor,texto){
  var v=String(valor==null?'':valor),tem=Array.prototype.some.call(sel.options,function(o){return o.value===v});
  if(!tem)sel.add(new Option(texto!=null&&texto!==''?String(texto):v,v));
  sel.value=v;
}
// lista de paredes da escolha: "Não informada" e as letras; croqui: A a D no de quatro, A a H na outra forma (c.paredes ausente vale 'ficha')
function medOpcoesParede(c){
  var letras=c.paredes==='croqui'?(c.forma==='outra'?MED_LETRAS:'ABCD').split(''):medLetras(c);
  return [['','Não informada']].concat(letras.map(function(l){return [l,l]}));
}
// diagonais só no cômodo de quatro paredes e fora do croqui, ou com rascunho nelas (contrato M4b, ponto 19)
function medDiagonaisMostra(c){
  return (c.forma==='quatro'&&c.paredes!=='croqui')||medRascPrefixo('i_diagonal_');
}
function medDiagonaisHTML(){
  return '<p class="med-sub small muted">Meça de canto a canto, na mesma altura das paredes. As paredes sozinhas não dizem se o cômodo está torto; as diagonais dizem.</p>'+
    '<div class="med-par">'+medCampo('i_diagonal_1_3','comp','medida','Do canto 1 ao canto 3 (mm)',{t:'diagonal',nome:'Diagonal 1-3',de:1,ate:3})+
    medCampo('i_diagonal_2_4','comp','medida','Do canto 2 ao canto 4 (mm)',{t:'diagonal',nome:'Diagonal 2-4',de:2,ate:4})+'</div><div class="med-conf-cartao" data-conf="diagonal"></div>';
}
// vigas, pilares e outros: a lista do cômodo; o botão some no limite de itens
function medObstaculosHTML(c){
  var ab=medFrenteEstado(c).item,ids=medLinhas('obstaculo').filter(function(id){return S.canWrite||medIdsDo(c,'obstaculo').indexOf(id)>=0}),h=ids.map(function(id,i){return ab===id?medNoDesenhoHTML('Obstáculo '+(i+1)):medObstaculoHTML(c,id,i+1)}).join('');
  if(!ids.length)h+='<p class="med-vazio">Nenhuma viga ou pilar ainda.</p>';
  if(S.canWrite&&medItensVivos(c)<MED_LIMITE_ITENS)h+='<div class="card-actions"><button class="btn" type="button" data-action="med-obstaculo-mais">+ Obstáculo</button></div>';
  return h;
}
function medObstaculoHTML(c,id,n){
  var it=c[id]&&typeof c[id]==='object'?c[id]:null,par=medValorDe(it,'parede'),nome='Obstáculo '+n,
    descVazio=!String(medValorDe(it,'desc')||'').trim(),
    sugs=S.canWrite?'<div class="med-sugs med-desc-sug" id="med-'+esc(id)+'-sugdesc"'+(descVazio?'':' hidden')+'>'+MED_SUGESTOES_OBST.map(function(s){return '<button class="btn sm" type="button" data-action="med-desc" data-item="'+esc(id)+'" data-texto="'+esc(s)+'">'+esc(s)+'</button>'}).join('')+'</div>':'';
  return '<div class="med-parede"><h4>'+esc(nome+(par?' · Parede '+par:''))+'</h4>'+
    medCampo(id,'desc','texto','O que é',medEx('obstaculo',nome,'o que é',{max:200}))+sugs+
    medCampo(id,'parede','escolha','Parede',Object.assign({opcoes:medOpcoesParede(c)},medEx('obstaculo',nome,'parede')))+
    '<div class="med-par">'+medCampo(id,'dist','medida','Do canto esquerdo (mm)',medEx('obstaculo',nome,'distância do canto esquerdo'))+medCampo(id,'largura','medida','Largura (mm)',medEx('obstaculo',nome,'largura'))+'</div>'+
    '<div class="med-par">'+medCampo(id,'alturaPiso','medida','Do piso até a peça (mm)',medEx('obstaculo',nome,'altura do piso'))+medCampo(id,'altura','medida','Altura da peça (mm)',medEx('obstaculo',nome,'altura'))+'</div>'+
    '<div class="med-par">'+medCampo(id,'sai','medida','Quanto sai da parede (mm)',medEx('obstaculo',nome,'quanto sai da parede'))+'</div>'+
    (S.canWrite?'<div class="med-acoes"><button class="btn sm" type="button" data-action="med-remover" data-item="'+esc(id)+'" data-t="obstaculo" data-quem="'+esc(nome)+'">Remover</button></div>':'')+'</div>';
}
// ---------- portas, janelas, vãos livres e pontos (contrato M4a, pontos 5, 6 e 12; ajustes, pontos 6, 9 e 10) ----------
// número por ordem na tela, dentro do tipo: "Janela 1", "Janela 2", "Porta 1" (mapa id → número)
function medNumeroNoTipo(ids){var cont={},out={};ids.forEach(function(id){var tp=medTipoDe(id)||'';cont[tp]=(cont[tp]||0)+1;out[id]=cont[tp]});return out}
function medTituloVao(tp,n){return (medRotulo(MED_TIPOS_VAO,tp)||'Vão livre')+' '+n}
function medTituloPonto(tp,n){if(!tp)return 'Ponto novo';if(tp==='outro')return 'Outro ponto '+n;return (medRotulo(MED_TIPOS_PONTO,tp)||tp)+' '+n}
// portas, janelas e vãos livres: o tipo vem do botão e aparece em "Mais medidas" (ou por rascunho)
function medVaosHTML(c){
  var ab=medFrenteEstado(c).item,ids=medLinhas('vao').filter(function(id){return S.canWrite||medIdsDo(c,'vao').indexOf(id)>=0}),num=medNumeroNoTipo(ids),
    h='<p class="med-sub small muted">Esquerda e direita são de quem olha a parede de dentro do cômodo.</p>'+ids.map(function(id){return ab===id?medNoDesenhoHTML(medTituloVao(medTipoDe(id),num[id])):medVaoHTML(c,id,num[id])}).join('');
  if(!ids.length)h+='<p class="med-vazio">Nenhuma porta ou janela ainda.</p>';
  if(S.canWrite&&medItensVivos(c)<MED_LIMITE_ITENS)h+='<div class="card-actions">'+[['porta','+ Porta'],['janela','+ Janela'],['vao','+ Vão livre']].map(function(b){return '<button class="btn" type="button" data-action="med-vao-mais" data-tipo="'+b[0]+'">'+b[1]+'</button>'}).join('')+'</div>';
  return h;
}
function medVaoHTML(c,id,n){
  var it=c[id]&&typeof c[id]==='object'?c[id]:null,tp=medTipoDe(id),base=medTituloVao(tp,n),par=medValorDe(it,'parede'),
    aberto=medMaisAberto(id),comPeitoril=tp!=='porta'||!medValorVazio(medValorDe(it,'peitoril'))||!!S.med.rasc[id+'.peitoril'];
  if(aberto&&S.med.mais[id]===undefined)S.med.mais[id]=true;
  return '<div class="med-parede"><div class="med-cab"><h4>'+esc(base+(par?' · Parede '+par:''))+'</h4>'+
    '<button class="btn sm" type="button" data-action="med-mais" data-chave="'+esc(id)+'" aria-expanded="'+(aberto?'true':'false')+'">'+(aberto?'Menos medidas':'Mais medidas')+'</button></div>'+
    medCampo(id,'parede','escolha','Parede',Object.assign({opcoes:medOpcoesParede(c)},medEx('vao',base,'parede')))+
    '<div class="med-par">'+medCampo(id,'dist','medida','Do canto esquerdo até o começo (mm)',medEx('vao',base,'distância do canto esquerdo'))+medCampo(id,'largura','medida','Largura (mm)',medEx('vao',base,'largura'))+'</div>'+
    '<div class="med-par">'+medCampo(id,'resto','medida','Do fim até o canto direito (mm)',medEx('vao',base,'distância até o canto direito'))+medCampo(id,'altura','medida','Altura (mm)',medEx('vao',base,'altura'))+'</div>'+
    (comPeitoril?medCampo(id,'peitoril','medida','Peitoril: do piso até o começo (mm)',medEx('vao',base,'peitoril')):'')+
    (aberto?medCampo(id,'tipo','escolha','Tipo',Object.assign({opcoes:MED_TIPOS_VAO},medEx('vao',base,'tipo')))+
      medCampo(id,'abre','escolha','Abre para',Object.assign({opcoes:MED_ABRE},medEx('vao',base,'abre para')))+
      medCampo(id,'guarnicao','medida','Largura da guarnição (mm)',medEx('vao',base,'guarnição')):'')+
    (S.canWrite?'<div class="med-acoes"><button class="btn sm" type="button" data-action="med-remover" data-item="'+esc(id)+'" data-t="vao" data-quem="'+esc(base)+'">Remover</button></div>':'')+'<div class="med-conf-cartao" data-conf="'+esc(id)+'"></div></div>';
}
// pontos: o primeiro campo é o tipo; os outros só aparecem depois de escolhido (o item nasce com a escolha)
function medPontosHTML(c){
  var ab=medFrenteEstado(c).item,ids=medLinhas('ponto').filter(function(id){return S.canWrite||medIdsDo(c,'ponto').indexOf(id)>=0}),num=medNumeroNoTipo(ids),
    h=ids.map(function(id){return ab===id?medNoDesenhoHTML(medTituloPonto(medTipoDe(id),num[id])):medPontoHTML(c,id,num[id])}).join('');
  if(!ids.length)h+='<p class="med-vazio">Nenhum ponto ainda.</p>';
  if(S.canWrite&&medItensVivos(c)<MED_LIMITE_ITENS)h+='<div class="card-actions"><button class="btn" type="button" data-action="med-ponto-mais">+ Ponto</button></div>';
  return h;
}
// quanto sobra até o canto direito, só para ler (contrato F3a, ponto 8): vazio quando falta medida ou a parede é do croqui
function medCantoDirTxt(c,id,cache){
  var it=c[id]&&typeof c[id]==='object'?c[id]:null;
  if(!it||it.apagado===true||!it.parede||it.dist===undefined||it.dist===null||c.paredes==='croqui')return '';
  // há texto recusado no campo: a conta seria do valor antigo, então não mostra
  if(S.med&&S.med.rasc&&S.med.rasc[id+'.dist'])return '';
  var L=it.parede,lg=cache&&cache[L]!==undefined?cache[L]:undefined;
  if(lg===undefined){var fr=medContas.frente.paredeDeFrente(c,L);lg=fr?fr.largura:null;if(cache)cache[L]=lg}
  var r=medContas.frente.doCantoDireito(it.dist,lg);
  if(!r)return '';
  return r.passa?'Passa da parede: confira.':'= '+r.mm+' mm do canto direito';
}
function medPontoHTML(c,id,n){
  var it=c[id]&&typeof c[id]==='object'?c[id]:null,tp=medTipoDe(id),base=medTituloPonto(tp,n),par=medValorDe(it,'parede'),
    ops=(tp?[]:[['','Escolha o tipo']]).concat(MED_TIPOS_PONTO);
  return '<div class="med-parede"><h4>'+esc(base+(tp&&par?' · Parede '+par:''))+'</h4>'+
    medCampo(id,'tipo','escolha','Tipo',Object.assign({opcoes:ops},medEx('ponto',base,'tipo')))+
    (tp?medCampo(id,'parede','escolha','Parede',Object.assign({opcoes:medOpcoesParede(c)},medEx('ponto',base,'parede')))+
      '<div class="med-par">'+medCampo(id,'dist','medida','Do canto esquerdo até o centro (mm)',medEx('ponto',base,'distância do canto esquerdo'))+medCampo(id,'altura','medida','Do piso até o centro (mm)',medEx('ponto',base,'altura'))+'</div>'+
      '<p class="small muted med-canto-dir" data-item="'+esc(id)+'">'+esc(medCantoDirTxt(c,id))+'</p>'+
      '<div class="med-cano" data-item="'+esc(id)+'" data-rev="'+medCanoBase(c,id).rev+'" data-valor="'+esc(medCanoBase(c,id).valor)+'">'+medCanoHTML(c,id)+'</div>'+
      medCampo(id,'obs','texto','Observação',medEx('ponto',base,'observação',{max:200})):'')+
    (S.canWrite?'<div class="med-acoes"><button class="btn sm" type="button" data-action="med-remover" data-item="'+esc(id)+'" data-t="ponto" data-quem="'+esc(base)+'">Remover</button></div>':'')+'</div>';
}
// ---------- tubulação no cartão do ponto (contrato F5, pontos 1 a 4): o painel "A tubulação passa por" ----------
var MED_CANO_LADOS=['cima','baixo','esquerda','direita'];
var MED_CANO_NOME={cima:'Cima',baixo:'Baixo',esquerda:'Esquerda',direita:'Direita'};
// o painel: sem parede só mostra o texto; com cano inválido, a mensagem; quem só lê não vê botão (ponto 2)
var MED_CANO_CURVAS=4;
var MED_FORA_PAREDE='O ponto passa da parede: a tubulação não foi desenhada.';
var MED_CANO_VERBO={cima:'Sobe (mm)',baixo:'Desce (mm)',esquerda:'Vai para a esquerda (mm)',direita:'Vai para a direita (mm)'};
function medCanoHTML(c,id){
  var it=c[id]&&typeof c[id]==='object'?c[id]:null,CANO=medCanoBase(c,id).valor,lido=medContas.frente.leCano(CANO),par=medValorDe(it,'parede');
  if(CANO!==''&&lido===null)return '<p class="small">Tubulação: a tela não conseguiu ler o que está gravado. Feche e abra a tela de novo.</p>';
  var tem=lido.caminhos.length>0;
  if(!par)return tem?'<p class="small">Tubulação: '+esc(medContas.frente.canoPorExtenso(CANO))+'. Escolha a parede para mudar.</p>':'';
  var tub=medContas.frente.tubulacaoDoPonto(Object.assign({},it,{cano:CANO}),medContas.frente.paredeDeFrente(c,par));
  var foraTxt=tem&&tub.estado==='fora'?'<p class="small">'+MED_FORA_PAREDE+'</p>':'';
  if(!S.canWrite)return tem?'<p class="med-cano-tit">A tubulação passa por:</p>'+lido.caminhos.map(function(tr,i){return '<p class="med-cano-linha"><b>'+MED_CANO_NOME[tr[0].lado]+':</b> '+esc(medContas.frente.canoPorExtenso(lido.texto.split('+')[i]))+'</p>'}).join('')+foraTxt:'';
  var ligados=lido.caminhos.map(function(tr){return tr[0].lado});
  var botoes=MED_CANO_LADOS.map(function(l){return '<button class="btn" type="button" data-action="med-cano-lado" data-lado="'+l+'" aria-pressed="'+(ligados.indexOf(l)>=0?'true':'false')+'">'+MED_CANO_NOME[l]+'</button>'}).join('');
  var cams=tem?lido.caminhos.map(function(tr,ci){return medCanoCamHTML(id,lido,tr,ci,tub)}).join(''):'<p class="small muted">Não informado</p>';
  return '<p class="med-cano-tit" id="med-cano-t-'+esc(id)+'">A tubulação passa por:</p>'+
    '<div class="med-cano-lados" role="group" aria-labelledby="med-cano-t-'+esc(id)+'">'+botoes+'</div>'+cams+foraTxt;
}
// um caminho: a linha escrita, cada trecho que termina numa curva (rótulo, leitura, campo, conta, erro) e os botões (contrato F6, 2)
function medCanoCamHTML(id,lido,tr,ci,tub){
  var lado=tr[0].lado,ult=tr.length-1,rasc=(S.med&&S.med.rasc)||{},cm=S.med&&S.med.canoCurva,
      aberta=!!cm&&cm.item===id&&cm.lado===lado,cams=tub&&tub.estado==='ok'?tub.caminhos[ci]:null,
      html='<div class="med-cano-cam" data-lado="'+lado+'"><p class="med-cano-linha"><b>'+MED_CANO_NOME[lado]+':</b> '+esc(medContas.frente.canoPorExtenso(lido.texto.split('+')[ci]))+'</p>';
  for(var i=0;i<ult;i++){
    var t=tr[i],k=id+'.cano-'+lado+'-'+i,r=rasc[k],fid='med-'+id+'-cano-'+lado+'-'+i,
        val=r?r.texto:(t.falta?'':String(t.mm)),cv=cams?cams.curvas[i]:null,
        conta=!r&&cv&&(cv.estado==='ok'||cv.estado==='passa')?cv.frase:'',passa=!!cv&&cv.estado==='passa';
    html+='<div class="fld med-campo med-cano-trecho"><div class="med-rotulo"><label for="'+esc(fid)+'">'+esc(MED_CANO_VERBO[t.lado])+'</label><span class="med-leitura">'+esc(medLeitura(val,false))+'</span></div>'+
      '<input id="'+esc(fid)+'" type="text" inputmode="numeric" autocomplete="off" aria-label="Caminho '+MED_CANO_NOME[lado]+', trecho '+(i+1)+': '+MED_CANO_VERBO[t.lado]+'" class="med-cano-mm" data-cano-item="'+esc(id)+'" data-cano-lado="'+lado+'" data-cano-i="'+i+'" value="'+esc(val)+'">'+
      (conta?(passa?'<div class="small med-aviso med-cano-conta">':'<p class="small med-cano-conta">')+esc(conta)+(passa?'</div>':'</p>'):'')+
      '<div class="med-erro">'+esc(r?r.msg:'')+'</div></div>';
  }
  html+='<div class="med-cano-acoes">'+(ult<MED_CANO_CURVAS?'<button class="btn" type="button" data-action="med-cano-curva" data-lado="'+lado+'" aria-label="Faz curva no caminho '+MED_CANO_NOME[lado]+'" aria-expanded="'+(aberta?'true':'false')+'">Faz curva</button>':'<p class="small muted">Limite de 4 curvas: conte o resto na observação.</p>')+
    (ult>=1?'<button class="btn" type="button" data-action="med-cano-tira" data-lado="'+lado+'" aria-label="Tirar curva do caminho '+MED_CANO_NOME[lado]+'">Tirar curva</button>':'')+'</div>';
  if(aberta){
    var uL=tr[ult].lado,opc=(uL==='cima'||uL==='baixo')?['esquerda','direita']:['cima','baixo'];
    html+='<div role="group" class="med-cano-vira" aria-labelledby="med-vira-'+id+'-'+lado+'"><span id="med-vira-'+id+'-'+lado+'">vira para</span>'+opc.map(function(o){return '<button class="btn" type="button" data-action="med-cano-vira" data-lado="'+lado+'" data-vira="'+o+'" aria-label="Vira para '+MED_CANO_NOME[o]+'">'+MED_CANO_NOME[o]+'</button>'}).join('')+'</div>';
  }
  return html+'</div>';
}
// troca o painel de cada ponto quando o cano, a revisão ou o HTML mudam. Com campo de trecho em foco ou rascunho deste ponto, espera (contrato F6, 6); forcaItem é o ponto da ação feita aqui
var medCanoTrocando=false; // ligada enquanto o HTML do painel é trocado: o foco que sai não grava nada (F6f, 3)
function medCanoAtualiza(c,el,forcaItem){
  el.querySelectorAll('.med-cano').forEach(function(x){
    var id=x.getAttribute('data-item'),bs=medCanoBase(c,id),cano=bs.valor,rev=String(bs.rev),html=medCanoHTML(c,id);
    if(id!==forcaItem&&x.querySelector('.med-cano-mm:focus'))return;
    if(x.getAttribute('data-valor')===cano&&x.getAttribute('data-rev')===rev&&x.getAttribute('data-sig')===html)return;
    var ativo=document.activeElement,ativoEm=ativo&&x.contains(ativo)?ativo:null,fo=ativoEm?medCanoSel(ativoEm):null;
    x.setAttribute('data-valor',cano);x.setAttribute('data-rev',rev);
    medCanoTrocando=true;try{medSetHTML(x,html)}finally{medCanoTrocando=false}
    // 6. foco sem destino: some o elemento de antes, o foco vai ao botão de lado do mesmo caminho (nunca ao body) (F6f, 6)
    if(fo){var nv=document.querySelector(fo);if(!nv&&ativoEm){var ln=ativoEm.getAttribute('data-lado')||ativoEm.getAttribute('data-cano-lado');if(ln)nv=x.querySelector('[data-action="med-cano-lado"][data-lado="'+ln+'"]')}if(nv&&nv.focus)nv.focus({preventScroll:true})}
  });
}
// redesenha o painel de um ponto (ação feita aqui) e devolve o foco ao botão ou campo indicado
function medCanoRedesenha(item,sel){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,el=$('#ficha-med');
  if(!c||!el)return;
  medCanoAtualiza(c,el,item);
  var pa=el.querySelector('.med-cano[data-item="'+item+'"]'),alvo=pa&&sel?pa.querySelector(sel):null;
  if(alvo&&alvo.focus)alvo.focus({preventScroll:!alvo.classList.contains('med-cano-mm')});
}
// a base do painel de um ponto (F6d, 1): com rascunho de trecho, o valor e a revisão de quando o rascunho nasceu; sem ele, a cópia
function medCanoBase(c,id){
  var m=S.med,it=c[id]&&typeof c[id]==='object'?c[id]:null;
  if(m&&m.canoEspera&&m.canoEspera[id]){
    if(medCanoTemRasc(id))return m.canoEspera[id];
    delete m.canoEspera[id];
  }
  return {valor:medTextoDe(medValorDe(it,'cano')),rev:medRevDe(it)};
}
// guarda o valor e a revisão que o painel mostrava quando nasce o rascunho (F6d, 1)
function medCanoEspera(item,pa){var m=S.med;if(!m||medCanoTemRasc(item))return;m.canoEspera=m.canoEspera||{};m.canoEspera[item]={valor:pa.dataset.valor||'',rev:Number(pa.dataset.rev)||0}}
// nome do trecho para a pessoa (o mesmo no rascunho, na mensagem e na lista de coisas não gravadas) (F6d, 5)
function medCanoNomeTrecho(lado,i){return 'Tubulação, trecho '+(i+1)+' ('+MED_CANO_NOME[lado]+')'}
// seletor de um elemento do painel, para devolver o foco ao mesmo lugar depois de um redesenho (F6d, 4)
function medCanoSel(el){
  if(el.id&&el.tagName==='INPUT')return '#'+el.id;
  var pa=el.closest('.med-cano'),item=pa?pa.getAttribute('data-item'):'',s='.med-cano[data-item="'+item+'"] [data-action="'+el.getAttribute('data-action')+'"][data-lado="'+el.getAttribute('data-lado')+'"]';
  if(el.getAttribute('data-vira'))s+='[data-vira="'+el.getAttribute('data-vira')+'"]';
  return s;
}
// toque que não age por rascunho: leva o foco ao primeiro campo com rascunho do ponto (F6d, 8)
function medCanoFoca(id){
  var m=S.med,ks=Object.keys((m&&m.rasc)||{}).filter(function(k){return k.indexOf(id+'.cano-')===0}).sort(),f=ks.length?document.getElementById('med-'+ks[0].replace('.','-')):null;
  if(f){if(f.scrollIntoView)f.scrollIntoView({block:'center'});if(f.focus)f.focus()}
}
function medCanoTemRasc(id){var m=S.med;return !!m&&!!m.rasc&&Object.keys(m.rasc).some(function(k){return k.indexOf(id+'.cano-')===0})}
// apaga os rascunhos de trecho do ponto: de um caminho (lado) e, se dado, a partir do índice desde
// apaga os rascunhos de trecho de um ponto e avisa uma frase por rascunho (F6d, 2)
function medCanoLimpaRasc(id){
  var m=S.med;if(!m||!m.rasc)return 0;
  var n=0;
  Object.keys(m.rasc).forEach(function(k){
    if(k.indexOf(id+'.cano-')!==0)return;
    var r=m.rasc[k];delete m.rasc[k];n++;
    toastJunta(medFraseNaoGravado(r.nome||'Tubulação',medMostraRasc(r)),true);
  });
  if(n){if(m.canoEspera)delete m.canoEspera[id];medFaixaSelo()}
  return n;
}
// rascunho de trecho cujo ponto sumiu, ficou apagado ou sem parede: apaga e avisa (F6d, 2)
function medCanoLimpaSem(c){
  var m=S.med;if(!m||!m.rasc||medSemCopia())return;
  var ids={};Object.keys(m.rasc).forEach(function(k){var n=k.indexOf('.cano-');if(n>=0)ids[k.slice(0,n)]=1});
  Object.keys(ids).forEach(function(id){
    var it=c[id]&&typeof c[id]==='object'?c[id]:null;
    if(!it||it.apagado===true||medValorVazio(medValorDe(it,'parede')))medCanoLimpaRasc(id);
  });
}
// troca de item no painel zera a escolha aberta (F6d, 9)
function medCanoZeraSe(m,novo){if(m&&m.frente&&m.frente.item!==novo)m.canoCurva=null}
// apaga os rascunhos de trecho de um ponto: de um caminho (lado) e, se dado, a partir do índice desde
function medCanoApagaRasc(id,lado,desde){
  var m=S.med;if(!m||!m.rasc)return;
  Object.keys(m.rasc).forEach(function(k){
    if(k.indexOf(id+'.cano-')!==0)return;
    var resto=k.slice((id+'.cano-').length).split('-');
    if(lado!==undefined&&resto[0]!==lado)return;
    if(desde!==undefined&&Number(resto[1])<desde)return;
    delete m.rasc[k];
  });
}
// o texto do cano a partir dos caminhos lidos: trecho com falta é lado:?, com medida lado:mm, o último só o lado (contrato F6, 3)
function medCanoTexto(caminhos){
  return caminhos.map(function(tr){return tr.map(function(t){return t.lado+(t.falta?':?':t.mm!==null?':'+t.mm:'')}).join('>')}).join('+');
}
// grava o cano inteiro do ponto com a revisão do painel; texto '' tira o campo. Com adiar (toque em curso) o painel só se redesenha depois (contrato F6, 4 e 6)
function medCanoGrava(item,rev,texto,falha,adiar){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null;
  if(!m||!c||!S.canWrite||medSemCopia())return false;
  if(!db){toast('Armazenamento indisponível nesta visualização.');return false}
  if(texto!==''&&medContas.frente.leCano(texto)===null)return false;
  var cid=c.id,obj={},pr,pn=$('#ficha-med .med-cano[data-item="'+item+'"]');
  obj[item]={t:'ponto',revVista:rev,cano:texto===''?null:texto};
  try{pr=Promise.resolve(db.collection('medicoes').doc(cid).update(obj))}catch(e){pr=Promise.reject(e)}
  if(pn)pn.setAttribute('data-valor',texto);
  var esp=m.canoEspera&&m.canoEspera[item];if(esp)esp.valor=texto;
  if(!adiar)medContasAtualiza();
  pr.then(function(){if(S.med===m&&m.comodoId===cid){medContasSe();medFaixaSelo()}},function(e){
    var msg=erro(e)||'Não foi possível salvar. Tente de novo.';
    if(S.med!==m||m.comodoId!==cid){toast(msg);return}
    if(falha)falha(msg);else toast(msg);
    medContasAtualiza();
  });
  return true;
}
// um toque num lado: liga (caminho reto) ou desliga (tira o caminho, pergunta antes se tem curva). O texto sai do valor que o painel mostra (ponto 3)
function medCanoLado(el){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null;
  if(!m||!c||!S.canWrite||medSemCopia())return;
  if(!db){toast('Armazenamento indisponível nesta visualização.');return}
  var cx=el.closest('.med-cano');if(!cx)return;
  var item=cx.dataset.item,rev=Number(cx.dataset.rev)||0,valor=cx.dataset.valor,lado=el.dataset.lado,it=c[item];
  if(MED_CANO_LADOS.indexOf(lado)<0)return;
  if(!it||typeof it!=='object'||it.apagado===true||medValorVazio(medValorDe(it,'parede'))){toast('Este item mudou. Confira de novo.');medContasAtualiza();return}
  var lido=medContas.frente.leCano(valor);if(lido===null)return;
  var ligado=lido.caminhos.some(function(tr){return tr[0].lado===lado}),partes=lido.texto?lido.texto.split('+'):[];
  // número que não serve (rascunho) segura o ligar; desligar limpa o rascunho do caminho
  if(!ligado&&medCanoTemRasc(item)){medCanoFoca(item);return}
  if(ligado){var cam=lido.caminhos.filter(function(tr){return tr[0].lado===lado})[0],n=cam.length-1;if(n>0&&!window.confirm('Tirar o caminho com '+n+(n===1?' curva':' curvas')+'?'))return}
  var novos=ligado?partes.filter(function(p,i){return lido.caminhos[i][0].lado!==lado}):partes.concat([lado]),
    texto=novos.join('+');
  if(texto!==''&&medContas.frente.leCano(texto)===null)return;
  medCanoApagaRasc(item,lado);
  if(m.canoCurva&&m.canoCurva.item===item)m.canoCurva=null;
  if(medCanoGrava(item,rev,texto))medCanoRedesenha(item,'[data-action="med-cano-lado"][data-lado="'+lado+'"]');
}
// Faz curva: abre ou fecha a escolha do lado (não grava nada). Com número que não serve, não age (ponto 6)
function medCanoCurva(el){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,cx=el.closest('.med-cano');
  if(!m||!c||!S.canWrite||medSemCopia()||!cx)return;
  var item=cx.dataset.item,lado=el.dataset.lado;
  if(medCanoTemRasc(item)){medCanoFoca(item);return}
  var aberta=!!m.canoCurva&&m.canoCurva.item===item&&m.canoCurva.lado===lado;
  m.canoCurva=aberta?null:{item:item,lado:lado};
  medCanoRedesenha(item,aberta?'[data-action="med-cano-curva"][data-lado="'+lado+'"]':'[data-action="med-cano-vira"][data-lado="'+lado+'"]');
}
// vira para: o último trecho ganha :? e entra o trecho novo no fim; o foco vai ao campo que ficou sem medida (contrato F6, 4)
function medCanoVira(el){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,cx=el.closest('.med-cano');
  if(!m||!c||!S.canWrite||medSemCopia()||!cx)return;
  var item=cx.dataset.item,lado=el.dataset.lado,nova=el.dataset.vira;
  if(medCanoTemRasc(item)){medCanoFoca(item);return}
  var lido=medContas.frente.leCano(cx.dataset.valor||'');if(lido===null)return;
  var cam=lido.caminhos.filter(function(tr){return tr[0].lado===lado})[0];
  if(!cam||cam.length-1>=MED_CANO_CURVAS)return;
  var idx=cam.length-1;
  cam[idx].falta=true;cam[idx].mm=null;
  cam.push({lado:nova,mm:null,falta:false});
  m.canoCurva=null;
  if(!medCanoGrava(item,Number(cx.dataset.rev)||0,medCanoTexto(lido.caminhos)))return;
  medCanoRedesenha(item,'#med-'+item+'-cano-'+lado+'-'+idx);
}
// tirar curva: tira o último trecho; o que passa a ser o último perde a medida, e os rascunhos a partir dele somem (contrato F6, 4)
function medCanoTira(el){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,cx=el.closest('.med-cano');
  if(!m||!c||!S.canWrite||medSemCopia()||!cx)return;
  var item=cx.dataset.item,lado=el.dataset.lado;
  var lido=medContas.frente.leCano(cx.dataset.valor||'');if(lido===null)return;
  var cam=lido.caminhos.filter(function(tr){return tr[0].lado===lado})[0];
  if(!cam||cam.length<2)return;
  cam.pop();
  var perdeu=cam.length-1;
  cam[perdeu].mm=null;cam[perdeu].falta=false;
  m.canoCurva=null;
  medCanoApagaRasc(item,lado,perdeu);
  if(!medCanoGrava(item,Number(cx.dataset.rev)||0,medCanoTexto(lido.caminhos)))return;
  medCanoRedesenha(item,'[data-action="med-cano-curva"][data-lado="'+lado+'"]');
}
// campo de um trecho: sair do campo, Enter, toque num botão ou sair da página grava. Vazio é "?"; medida inteira de 1 a 100000 (contrato F6, 5)
// devolve false quando o valor não serve (fica o rascunho com a mensagem no campo)
function medCanoGravaTrecho(el,adiar){
  var m=S.med;
  if(medCanoTrocando)return true; // o painel está sendo trocado: nada a gravar agora (F6f, 3)
  if(!m||m.descarta||!el||!el.dataset||!el.dataset.canoItem||!S.canWrite)return true;
  var item=el.dataset.canoItem,lado=el.dataset.canoLado,i=Number(el.dataset.canoI),k=item+'.cano-'+lado+'-'+i,
      nome=medCanoNomeTrecho(lado,i),txt=el.value==null?'':String(el.value),
      ini=el.dataset.ini===undefined?'':String(el.dataset.ini),pa=el.closest('.med-cano'),c=m.comodoId?medComodo(m.comodoId):null,adia=!!adiar||medToque;
  if(!pa)return true;
  if(!c){
    // sessão vencida: o mesmo aviso de medGravaCampo; o texto fica no campo
    if(m.comodoId&&txt.trim()!==ini.trim()){var frase=medFraseNaoGravado(nome,txt.trim());toast(frase+' Entre de novo e digite outra vez.',true);medGuardaPerdido(frase);el.dataset.ini=txt}
    return true;
  }
  // volta ao valor de antes: some o rascunho e a mensagem; o painel volta a acompanhar o cano do colega (F6c, 2)
  if(medChave(txt,false)===medChave(ini,false)){delete m.rasc[k];var cartaoIgual=el.closest('.med-cano-trecho');if(cartaoIgual)medSetTxt(cartaoIgual,'.med-erro','');var cIgual=cartaoIgual&&cartaoIgual.querySelector('.med-cano-conta');if(cIgual)cIgual.hidden=false;if(!adia)medContasSe();medFaixaSelo();return true}
  var rev=Number(pa.dataset.rev)||0,novo='?';
  if(txt.trim()!==''){
    var p=medLe(txt,false);
    if(p.erro){medCanoEspera(item,pa);m.rasc[k]={texto:txt,ini:ini,rev:rev,msg:p.erro,nome:nome};var cartao=el.closest('.med-cano-trecho');if(cartao)medSetTxt(cartao,'.med-erro',p.erro);var cX=cartao&&cartao.querySelector('.med-cano-conta');if(cX)cX.hidden=true;medFaixaSelo();return false}
    novo=String(p.v);
  }
  // o texto novo sai do valor que o painel mostra, trocando só este trecho
  var lidoP=medContas.frente.leCano(pa.dataset.valor||''),cams=lidoP?lidoP.caminhos:null,cam=cams?cams.filter(function(tr){return tr[0].lado===lado})[0]:null;
  delete m.rasc[k];
  if(!cam||!cam[i]){toast('Este caminho mudou. Confira de novo.');medContasAtualiza();return true}
  if(novo==='?'){cam[i].falta=true;cam[i].mm=null}else{cam[i].falta=false;cam[i].mm=Number(novo)}
  el.dataset.ini=txt;
  var base={valor:pa.dataset.valor||'',rev:rev};
  var falha=function(msg){
    // a falha: a base é a de antes desta gravação; o ini volta ao campo (achado pelo id, não pelo el antigo); o número digitado fica
    m.canoEspera=m.canoEspera||{};m.canoEspera[item]=base;m.rasc[k]={texto:txt,ini:ini,rev:rev,msg:msg,nome:nome};
    var ca=document.getElementById('med-'+item+'-cano-'+lado+'-'+i);if(ca)ca.dataset.ini=ini;
    var cf=ca&&ca.closest('.med-cano-trecho');if(cf)medSetTxt(cf,'.med-erro',msg);medFaixaSelo()};
  var ok=medCanoGrava(item,rev,medCanoTexto(cams),falha,adia);
  if(!ok){falha('Não foi possível salvar. Tente de novo.');return false}
  return true;
}
// Enter: grava e vai para o próximo campo de trecho do painel; no último tira o foco; valor que não serve fica no campo (contrato F6, 5)
function medCanoEnter(el){
  var item=el.dataset.canoItem,lista=function(){return Array.prototype.slice.call(document.querySelectorAll('#ficha-med .med-cano[data-item="'+item+'"] .med-cano-mm'))},
    antes=lista(),idx=antes.indexOf(el);
  if(!medCanoGravaTrecho(el))return;
  var prox=idx>=0?lista()[idx+1]:null;
  if(prox)medCanoRedesenha(item,'#'+prox.id);else if(el.blur)el.blur();
}
// sugestão do obstáculo: põe o texto no campo e grava uma vez (contrato M4a, ponto 7)
function medDescSugestao(el){
  var item=el.dataset.item,inp=document.getElementById('med-'+item+'-desc');
  if(!S.med||!inp||!S.canWrite)return;
  if(inp.dataset.ini===undefined)inp.dataset.ini=inp.value;
  inp.value=el.dataset.texto||'';
  medGravaCampo(inp);
  medSugDesc(item);
}
// a sugestão só aparece com "O que é" vazio: some sem redesenhar, porque o campo pode estar em foco
function medSugDesc(item){
  var s=document.getElementById('med-'+item+'-sugdesc'),inp=document.getElementById('med-'+item+'-desc');
  if(s&&inp)s.hidden=String(inp.value).trim()!=='';
}
// ---------- conferência das medidas (contrato M4b, pontos 15 a 17; ajustes, pontos 15 a 17) ----------
// medContas é a cópia de contasDaMedicao (acima). Quem conta é o servidor; aqui só se monta o texto da tela.
var MED_CONF_MEDIDAS=['comp','compBaixo','compAlto','dist','largura','altura','peitoril','resto','guarnicao','alturaPiso','sai'];
// nome curto do campo nas mensagens, como o data-nome dos cartões (ponto 12); o que não está aqui sai só com o título
var MED_CONF_NOMES={vao:{dist:'distância do canto esquerdo',largura:'largura',resto:'distância até o canto direito',altura:'altura',peitoril:'peitoril',guarnicao:'guarnição',abre:'abre para',tipo:'tipo',parede:'parede'},
  ponto:{parede:'parede',dist:'distância do canto esquerdo',altura:'altura',obs:'observação',tipo:'tipo',cano:'tubulação'},
  obstaculo:{desc:'o que é',parede:'parede',dist:'distância do canto esquerdo',largura:'largura',alturaPiso:'altura do piso',altura:'altura',sai:'quanto sai da parede'},
  parede:{compBaixo:'junto ao piso',compAlto:'junto ao teto',obs:'observação'},altura:{onde:'onde'},foto:{legenda:'legenda'}};
// linhas da tela do cômodo aberto, na ordem dos cartões (mesmo filtro de medVaosHTML e companhia)
function medLinhasTela(c,t){return medLinhas(t).filter(function(id){return S.canWrite||medIdsDo(c,t).indexOf(id)>=0})}

