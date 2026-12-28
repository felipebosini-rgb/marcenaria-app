function medConfTitulo(c,k,tits){
  if(tits)return tits[k]||'Item';
  var it=c[k]&&typeof c[k]==='object'?c[k]:{},t=it.t,ids,n;
  if(t==='parede')return 'Parede '+k.slice(-1).toUpperCase();
  if(t==='diagonal')return 'Diagonal '+k.slice(-3).replace('_','-');
  if(t==='vao'||t==='ponto'){ids=medLinhasTela(c,t);n=medNumeroNoTipo(ids)[k]||1;return t==='vao'?medTituloVao(medTipoDe(k),n):medTituloPonto(medTipoDe(k),n)}
  var rot={altura:'Altura',obstaculo:'Obstáculo',nota:'Anotação',foto:'Foto'}[t];
  if(!rot)return 'Item';
  ids=medLinhasTela(c,t);n=ids.indexOf(k)+1;
  return rot+' '+(n||1);
}
// valor como a pessoa lê: medida com "mm", escolha com o texto da opção, vazio como null
function medConfValor(t,campo,v){
  if(v===null||v===undefined||v==='')return null;
  if(MED_CONF_MEDIDAS.indexOf(campo)>=0)return v+' mm';
  if(campo==='cano'){var lc=medContas.frente.leCano(v);return lc===null?'texto que a tela não conseguiu ler':medContas.frente.canoPorExtenso(v)}
  if(campo==='tipo')return medRotulo(t==='vao'?MED_TIPOS_VAO:MED_TIPOS_PONTO,v)||String(v);
  if(campo==='abre')return medRotulo(MED_ABRE,v)||String(v);
  return String(v);
}
// quem e quando de um valor, como a tela mostra: "Ana, 24/12/2026 às 10h05"; sem nome nem data, vazio (contrato M5, E1)
function medQuem(o){var q=[];if(o&&o.por)q.push(String(o.por));var d=o&&(o.medidoEm||o.em);if(d&&!isNaN(Date.parse(d)))q.push(custoQuandoTxt(d));return q.join(', ')}
// escolha de um dos dois valores: manter o que a tela mostra, voltar ao valor do outro celular, ou remover o item que outro celular tirou (contrato M5, E1)
function medResolve(el){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,item=el.dataset.item,campo=el.dataset.campo,acao=el.dataset.acao,it=c&&c[item];
  if(!m||!c||!S.canWrite)return;
  if(!db){toast('Armazenamento indisponível nesta visualização.');return}
  if(!it||typeof it!=='object'||it.apagado===true){toast('Este item mudou. Confira de novo.');medContasSe();return}
  if(acao==='remover'&&!el.hasAttribute('data-armed')){
    el.setAttribute('data-armed','1');el.textContent='Remover?';
    setTimeout(function(){if(el.isConnected&&el.hasAttribute('data-armed')){el.removeAttribute('data-armed');el.textContent='Remover'}},4000);
    return;
  }
  if(el.dataset.indo)return;el.dataset.indo='1';setTimeout(function(){delete el.dataset.indo},1500); // toque duplo: uma escolha, um pedido
  if(campo==='cano')medCanoLimpaRasc(item); // a escolha do conflito vale a tela; o rascunho de trecho sai com aviso (F6d, 2)
  var t=it.t,cps=MED_CAMPOS_ITEM[t],semValor=!!cps&&!medTemValor(it,cps.concat(['tipo'])),upd={t:t,revVista:Number(el.dataset.rev)||0,resolvido:[campo]};
  if(t==='parede')upd.rot=item.slice(-1).toUpperCase();
  if(acao==='voltar')upd[campo]=JSON.parse(el.dataset.v);
  if(acao==='manter')upd[campo]=campo==='apagado'?false:JSON.parse(el.dataset.v);
  if(acao==='remover')upd.apagado=true;
  // legenda que volta a "Parede X" também devolve a parede da foto (E1, B2)
  if(t==='foto'&&campo==='legenda'&&acao==='voltar'){var mp=/^Parede ([A-H])$/.exec(upd[campo]);upd.parede=mp?mp[1]:null}
  // altura e anotação que outro celular tirou saem da lista de novos, como medRemove (E1, B1)
  if(acao==='remover'&&(t==='altura'||t==='nota')){var lst=medLista(t);m[lst]=(m[lst]||[]).filter(function(x){return x!==item})}
  // item sem valor nenhum: a linha "removeu" não aparece na tela e tem de sair junto; deixar vazio é remover
  var outros=(Array.isArray(it.antes)?it.antes:[]).some(function(l){return !!l&&typeof l==='object'&&l.campo!==campo&&l.campo!=='apagado'&&!medValorVazio(l.valor)});
  if(semValor&&campo!=='apagado'){if(acao==='voltar'||!outros)upd.resolvido.push('apagado');if(acao==='manter'&&!outros&&!medAvulso(t)&&upd[campo]===null)upd.apagado=true}
  var cid=c.id;
  delete m.rasc[item+'.'+campo];
  var obj={};obj[item]=upd;
  save(function(){return db.collection('medicoes').doc(cid).update(obj)}).then(function(){if(S.med===m){m.sujo=true;medAtualizaCampos();medContasSe();medFaixaSelo();medEstrutura(false)}});
}
// conflito de um item: um registro por campo, com a última linha de antes desse campo e os outros valores (contrato M4b; M5, E1: botões e autores)
function medConfConflito(c,k,tits){
  var it=c[k]&&typeof c[k]==='object'?c[k]:{},t=it.t,out=[],ord=[],ult={};
  if(c.paredes==='croqui'&&(k.indexOf('i_parede_')===0||k.indexOf('i_diagonal_')===0))return out;
  if(k.indexOf('i_diagonal_')===0&&c.forma!=='quatro')return out;
  var tit=medConfTitulo(c,k,tits),pode=!!(S.canWrite&&S.med)&&!tits,og=it.origem&&typeof it.origem==='object'?it.origem:{},pend=!!(window.KlNet&&KlNet.pendente&&KlNet.pendente('medicoes',c.id)),rev=medRevDe(it),longo=function(s){return Array.from(String(s)).length>24};
  (Array.isArray(it.antes)?it.antes:[]).forEach(function(l){
    if(!l||typeof l!=='object'||Array.isArray(l)||typeof l.campo!=='string')return;
    if(l.campo!=='apagado'){var at=Object.prototype.hasOwnProperty.call(it,l.campo)&&it[l.campo]!==undefined?it[l.campo]:null;if((l.valor===undefined?null:l.valor)===at)return}
    if(!Object.prototype.hasOwnProperty.call(ult,l.campo))ord.push(l.campo);
    ult[l.campo]=l;
  });
  ord.forEach(function(campo){
    if(t==='foto'&&campo==='parede')return;
    var l=ult[campo],v=l.valor===undefined?null:l.valor,atual=Object.prototype.hasOwnProperty.call(it,campo)&&it[campo]!==undefined?it[campo]:null;
    if(v===atual)return;
    // apagado: outro celular tirou o item; é texto comum e nunca conta no botão do topo (contrato M4b, ponto 16)
    if(campo==='apagado'){var cps=MED_CAMPOS_ITEM[t],tem=!cps||medTemValor(it,cps.concat(['tipo']));
      if(v===true&&tem){
        var qr=medQuem(l),bts=[];
        if(pode){bts.push({acao:'manter',rotulo:'Manter',v:false});if(t!=='foto')bts.push({acao:'remover',rotulo:'Remover'})}
        var coisa=t==='foto'?'a foto':t==='nota'?'a anotação':'a medida';
        out.push({conf:true,txt:tit+': outra pessoa removeu, mas '+coisa+' foi mantida.'+(bts.length?' Escolha se ela fica.':''),ressalva:false,det:qr?'Removeu: '+qr+'.':'',item:k,campo:campo,rev:rev,botoes:bts});
      }
      return;
    }
    var medida=MED_CONF_MEDIDAS.indexOf(campo)>=0,nome=(MED_CONF_NOMES[t]||{})[campo],rot=nome?tit+', '+nome:tit;
    var atualTxt=medConfValor(t,campo,atual),antesTxt=medConfValor(t,campo,v);
    // outros valores diferentes do atual, sem repetir; o valor do último antes (v) é "o do outro celular"
    var outros=[];
    (Array.isArray(it.antes)?it.antes:[]).forEach(function(x){
      if(!x||typeof x!=='object'||x.campo!==campo)return;
      var xv=x.valor===undefined?null:x.valor;
      if(JSON.stringify(xv)===JSON.stringify(atual))return;
      if(outros.some(function(o){return JSON.stringify(o.v)===JSON.stringify(xv)}))return;
      outros.push({v:xv,txt:medConfValor(t,campo,xv)});
    });
    var extras=outros.filter(function(o){return JSON.stringify(o.v)!==JSON.stringify(v)});
    var og2=og[campo],atencao=!!og2&&!!og2.medidoEm&&!!l.medidoEm&&!isNaN(Date.parse(og2.medidoEm))&&!isNaN(Date.parse(l.medidoEm))&&Date.parse(og2.medidoEm)<Date.parse(l.medidoEm);
    // autor de cada valor: o que ficou (de origem, sem autor enquanto a cópia não subiu) e o do outro celular
    var qa=(atual===null||pend)?'':medQuem(og2||it),qo=medQuem(l),det=[];
    // tubulação: cada valor inteiro e numerado; "Opção 1" é o que ficou; os botões citam o número (contrato F5, ponto 6)
    if(campo==='cano'){
      var ops=[{v:atual,txt:atualTxt===null?'não informado':atualTxt}].concat(outros.map(function(o){return {v:o.v,txt:o.txt===null?'não informado':o.txt}})),nq=0;
      ops.forEach(function(o,i){if(JSON.stringify(o.v)===JSON.stringify(v))nq=i});
      if(atual!==null&&qa)det.push('Opção 1: '+qa+'.');
      if(qo)det.push('Opção '+(nq+1)+': '+qo+'.');
      var txtC=rot+': dois celulares anotaram diferente. '+ops.map(function(o,i){return 'Opção '+(i+1)+(i===0?' (a que ficou)':'')+': '+o.txt}).join('. ')+'.';
      if(atencao)txtC='Atenção: o valor que ficou foi digitado antes. '+txtC;
      var bC=[];
      if(pode){bC.push({acao:'manter',rotulo:'Manter a opção 1',v:atual});ops.slice(1).forEach(function(o,i){bC.push({acao:'voltar',rotulo:'Voltar para a opção '+(i+2),v:o.v})})}
      txtC+=bC.length?' Confira no local e escolha qual vale.':' Confira no local.';
      out.push({conf:true,txt:txtC,ressalva:false,det:det.join(' '),item:k,campo:campo,rev:rev,botoes:bC});
      return;
    }
    if(atual!==null&&qa)det.push(atualTxt+': '+qa+'.');
    if(qo)det.push((antesTxt===null?'vazio':antesTxt)+': '+qo+'.');
    var txt=rot+': '+(atualTxt===null?'ficou vazio':'ficou '+atualTxt)+', e outro celular '+(antesTxt===null?'deixou o campo vazio':'tinha anotado '+antesTxt)+'.';
    if(extras.length)txt+=' Também foi anotado '+extras.map(function(o){return o.txt===null?'vazio':o.txt}).join(', ')+'.';
    if(atencao)txt='Atenção: o valor que ficou foi digitado antes. '+txt;
    var botoes=[];
    if(pode){
      botoes.push({acao:'manter',rotulo:atualTxt===null?'Deixar vazio':longo(atualTxt)?'Manter o texto atual':'Manter '+atualTxt,v:atual});
      outros.forEach(function(o){if(o.v!==null)botoes.push({acao:'voltar',rotulo:longo(o.txt)?'Voltar para o outro texto':'Voltar para '+o.txt,v:o.v})});
    }
    txt+=botoes.length?' Confira no local e escolha qual vale.':' Confira no local.';
    out.push({conf:true,txt:txt,ressalva:false,det:det.join(' '),item:k,campo:campo,rev:rev,botoes:botoes});
  });
  return out;
}
// monta a conferência para a tela: o que o servidor conta, com as palavras da tela. Sem efeito na ficha (contrato M4b, pontos 16 e 17)
// linhas: vão mínimo e altura mínima. esquadro: diagonais e fresta. avisos: trechos, conflitos, limite e, no fim, acabamento. porItem: avisos dos cartões. nTopo: o que conta no botão do topo.
function medConferencia(c,tits){
  var croqui=c.paredes==='croqui',doc=c.paredes?c:Object.assign({},c,{paredes:'ficha'});
  var r=medContas(doc,S.cfg?S.cfg.medicaoTolerancia:undefined),e=r.esquadro;
  var temDiag=r.avisos.some(function(a){return a.conta==='diagonal'});
  var alturas=medIdsDo(c,'altura').filter(function(id){return typeof c[id].comp==='number'}).length;
  var linhas=[],esq=[],avisos=[],acab=[],porItem={},porAqui={};
  var add=function(lista,txt,ressalva){lista.push({txt:txt,ressalva:!!ressalva})};
  var semDado=!croqui&&!r.paredes.length&&r.alturaMinima===null&&!e&&!r.avisos.some(function(a){return a.conta!=='paredes_acabadas'&&a.conta!=='piso_acabado'});
  if(croqui&&r.alturaMinima===null)add(linhas,'As medidas das paredes estão no desenho do Axiordos.');
  if(semDado)add(linhas,'As contas aparecem quando as paredes estiverem medidas.');
  if(!croqui&&!semDado){
    r.paredes.forEach(function(p){
      var it=c['i_parede_'+p.rot.toLowerCase()]||{},n=['comp','compBaixo','compAlto'].filter(function(f){return typeof it[f]==='number'}).length;
      if(n>1)add(linhas,'Parede '+p.rot+': vão mínimo '+p.vaoMinimo+' mm'+(p.diferenca>0?' (as medidas variam '+p.diferenca+' mm).':'.'));
    });
  }
  if(alturas>1&&r.alturaMinima!==null)add(linhas,'Altura mínima: '+r.alturaMinima+' mm.');
  if(!semDado){
    if(e&&e.prova&&!temDiag)add(esq,'As diagonais fecham com as paredes: a 2-4 deveria medir '+Math.round(e.prova.esperada)+' e mediu '+e.prova.medida+'.');
    r.avisos.forEach(function(a){
      var k,tx;
      if(a.conta==='esquadro')add(esq,e?'Falta uma diagonal para provar as medidas.':'Esquadro não medido: meça as duas diagonais.');
      else if(a.conta==='diagonal'){add(esq,a.texto,a.exigeRessalva);porAqui.diagonal=(porAqui.diagonal||[]).concat([{txt:a.texto,ressalva:!!a.exigeRessalva}])}
      else if(a.conta==='fora_esquadro'){
        if(temDiag)return;
        add(esq,a.texto,a.exigeRessalva);
        if(e&&e.prova&&!temDiag){var d=e.desvios.reduce(function(m,x){return x.mm>m.mm?x:m});if(d.comprimento>0)add(esq,'Numa bancada de 600 mm de fundo, a fresta no canto '+d.canto+' é de '+Math.round(600*d.mm/d.comprimento)+' mm.')}
      }
      else if(a.conta.indexOf('trechos:')===0){k=a.conta.slice(8);tx=medConfTitulo(c,k,tits)+': '+a.texto;add(avisos,tx,a.exigeRessalva);porAqui[k]=(porAqui[k]||[]).concat([{txt:tx,ressalva:!!a.exigeRessalva}])}
      else if(a.conta.indexOf('conflito:')===0)medConfConflito(c,a.conta.slice(9),tits).forEach(function(x){avisos.push(x)});
      else if(a.conta==='paredes_acabadas'||a.conta==='piso_acabado')add(acab,a.texto);
      else add(avisos,a.texto,a.exigeRessalva);
    });
    acab.forEach(function(x){avisos.push(x)});
  }
  if(!linhas.length&&!esq.length&&!avisos.length)add(linhas,'Nenhum aviso com as medidas anotadas até agora.');
  porItem=porAqui;
  var nTopo=esq.concat(avisos).filter(function(x){return x.ressalva}).length;
  return {esquadro:esq,linhas:linhas,avisos:avisos,porItem:porItem,nTopo:nTopo};
}
function medConfHTML(lista){return lista.map(function(x){
  if(x.conf){
    var bts=(x.botoes||[]).map(function(b){return '<button class="btn sm" type="button" data-action="med-resolve" data-acao="'+b.acao+'" data-item="'+esc(x.item)+'" data-campo="'+esc(x.campo)+'" data-rev="'+esc(x.rev)+'"'+(b.v===undefined?'':' data-v="'+esc(JSON.stringify(b.v))+'"')+'>'+esc(b.rotulo)+'</button>'}).join('');
    return '<div class="med-conflito"><p class="small">'+esc(x.txt)+'</p>'+(x.det?'<p class="small muted">'+esc(x.det)+'</p>':'')+(bts?'<div class="med-acoes">'+bts+'</div>':'')+'</div>';
  }
  return x.ressalva?'<div class="med-aviso" role="note"><span>'+esc(x.txt)+'</span></div>':'<p class="small">'+esc(x.txt)+'</p>'}).join('')}
// troca o conteúdo só se o texto mudou (guardado no próprio nó): o que está em foco fica como está
function medSetHTML(el,html){if(!el||el.getAttribute('data-sig')===html)return;el.setAttribute('data-sig',html);el.innerHTML=html}
// troca só o texto: o bloco, os avisos dos cartões e das diagonais, e a linha do topo. Nunca redesenha a ficha nem tira o foco
function medContasAtualiza(){
  medFrenteAtualiza();
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,el=$('#ficha-med');
  if(c)medCanoLimpaSem(c);
  if(!c||!el||!document.getElementById('med-contas'))return;
  // o canto direito muda sozinho; a largura de cada parede sai uma vez (contrato F3a, ponto 8)
  var cant={};el.querySelectorAll('.med-canto-dir').forEach(function(p){var t=medCantoDirTxt(c,p.getAttribute('data-item'),cant);if(p.textContent!==t)p.textContent=t});
  medCanoAtualiza(c,el);
  var conf=medConferencia(c);
  medSetHTML(document.getElementById('med-contas'),medConfHTML(conf.linhas.concat(conf.esquadro,conf.avisos)));
  el.querySelectorAll('.med-conf-cartao').forEach(function(x){medSetHTML(x,medConfHTML(conf.porItem[x.getAttribute('data-conf')]||[]))});
  var n=conf.nTopo,tx=document.getElementById('med-contas-txt'),viva=document.getElementById('med-contas-viva'),bt=document.getElementById('med-contas-btn');
  var txt=n===0?'':n===1?'1 aviso de conferência':n+' avisos de conferência';
  // o botão tem o texto; o span à parte (só para leitor de tela) recebe o mesmo texto (contrato M4b, ponto 17, ajustes)
  if(tx&&tx.textContent!==txt)tx.textContent=txt;
  if(viva&&viva.textContent!==txt)viva.textContent=txt;
  if(bt){var vis=n?'visible':'hidden';if(bt.style.visibility!==vis)bt.style.visibility=vis}
  var sec=document.getElementById('med-conferir');if(sec){var ab=!!(sec.querySelector('details')&&sec.querySelector('details').open);medSetHTML(sec,medConferirHTML(c));var dt=sec.querySelector('details');if(dt&&ab)dt.open=true}
}
// com toque em curso, a conta espera o toque acabar (medSolta); fora dele, muda na hora
function medContasSe(){if(!medToque)medContasAtualiza()}
