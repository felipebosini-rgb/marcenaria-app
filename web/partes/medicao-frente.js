// ---------- paredes de frente (contrato F1b): o desenho sai dos campos que já existem; nada novo é gravado ----------
// as letras das paredes de frente (contrato F7: a ficha completa usa a mesma lista da seção)
function medFrenteLetras(c){return medContas.frente.letrasDeFrente(c,medOpcoesParede(c).map(function(o){return o[0]}).filter(function(x){return x!==''}))}
// estado da seção: a aba (letra) e o item aberto no cartão; acerta o que não existe mais (pode rodar mais de uma vez)
function medFrenteEstado(c){
  var m=S.med;
  if(!m.frente)m.frente={letra:'',item:'',esc:null,marca:null};
  var f=m.frente,letras=medFrenteLetras(c),
    it=f.item?c[f.item]:null,tipo=!!it&&typeof it==='object'&&(it.t==='vao'||it.t==='ponto'||it.t==='obstaculo'),
    ok=tipo&&(it.apagado===true?medTemRasc(f.item):!!it.parede);
  if(f.item&&!ok)f.item='';
  if(f.item&&it.apagado!==true&&it.parede!==f.letra)f.letra=it.parede;
  if(letras.indexOf(f.letra)<0){f.letra=letras[0]||'';f.item=''}
  // a escolha some quando há item aberto; a lista só fica com o que ainda existe; a marca some com a aba (contrato F3a, ponto 1)
  if(f.item)f.esc=null;
  if(f.esc&&f.esc.modo==='lista'){var vivos=f.esc.ids.filter(function(id){return medFrenteOk(c,id)});f.esc=vivos.length?{modo:'lista',ids:vivos}:null}
  if(f.marca&&f.marca.letra!==f.letra){f.esc=null;f.marca=null}
  if(!f.item&&!f.esc)f.marca=null;
  return {letras:letras,letra:f.letra,item:f.item,esc:f.esc,marca:f.marca};
}
// títulos, siglas e números dos vãos, pontos e obstáculos da tela (mesma numeração dos cartões)
function medFrenteTitulos(c){
  var out={},nv=medLinhasTela(c,'vao'),np=medLinhasTela(c,'ponto'),no=medLinhasTela(c,'obstaculo'),nnv=medNumeroNoTipo(nv),nnp=medNumeroNoTipo(np);
  nv.forEach(function(id){var tp=medTipoDe(id),n=nnv[id];out[id]={titulo:medTituloVao(tp,n),sigla:medContas.frente.siglaDoItem({t:'vao',tipo:tp})+n,n:n}});
  np.forEach(function(id){var tp=medTipoDe(id),n=nnp[id];out[id]={titulo:medTituloPonto(tp,n),sigla:medContas.frente.siglaDoItem({t:'ponto',tipo:tp})+n,n:n}});
  no.forEach(function(id,i){out[id]={titulo:'Obstáculo '+(i+1),sigla:medContas.frente.siglaDoItem({t:'obstaculo',tipo:medTipoDe(id)})+(i+1),n:i+1}});
  return out;
}
// a parede de frente, o desenho dela e os títulos (o desenho recebe o mapa id → sigla)
function medFrenteDesenho(c,letra,titulos){
  var tt=titulos||medFrenteTitulos(c),sg={},fr=medContas.frente.paredeDeFrente(c,letra);
  Object.keys(tt).forEach(function(k){sg[k]=tt[k].sigla});
  return {fr:fr,d:medContas.frente.desenhoDaFrente(fr,sg),tt:tt};
}
// seção "Paredes de frente": abas, desenho e o cartão do item aberto
function medFrenteHTML(c){
  var e=medFrenteEstado(c);
  if(!e.letras.length)return '<p class="med-vazio">Acrescente uma parede para ver o desenho.</p>'+medFrentePontosSemHTML(c);
  var h='<div class="med-abas" role="group" aria-label="Paredes">'+e.letras.map(function(l){return '<button class="btn sm med-aba" type="button" data-action="med-frente-aba" data-letra="'+esc(l)+'" aria-pressed="'+(l===e.letra?'true':'false')+'" aria-label="Parede '+esc(l)+'">'+esc(l)+'</button>'}).join('')+'</div>'+
    '<div id="med-frente-desenho">'+medFrenteDesenhoHTML(c,e.letra,e.item,e.esc,e.marca)+'</div>';
  // B7: o botão de fechar vem antes do cartão, para a mensagem de erro de um campo não empurrar o botão
  if(e.item)h+='<div id="med-frente-cartao" tabindex="-1"><div class="med-acoes"><button class="btn" type="button" data-action="med-frente-fechar">Fechar e voltar para a lista</button></div>'+medFrenteCartaoHTML(c,e.item)+'</div>';
  else if(e.esc)h+=medFrenteEscolhaHTML(c,e.esc);
  return h;
}
// o cartão do item aberto: o mesmo HTML da lista, com o mesmo número
function medFrenteCartaoHTML(c,id){
  var t=medFrenteTitulos(c)[id];if(!t)return '';
  if(c[id].t==='vao')return medVaoHTML(c,id,t.n);
  if(c[id].t==='ponto')return medPontoHTML(c,id,t.n);
  return medObstaculoHTML(c,id,t.n);
}
// no lugar do cartão aberto, na lista: uma frase (um cartão só por item)
function medNoDesenhoHTML(titulo){return '<p class="med-no-desenho small muted">'+esc(titulo)+': aberto no desenho da parede '+esc(S.med.frente.letra)+'.</p>'}
// pontos vivos sem parede, no cômodo inteiro (contrato F1b, ponto 4)
function medFrentePontosSemHTML(c){
  var n=medIdsDo(c,'ponto').filter(function(id){return !c[id].parede}).length;
  return n?'<p class="med-sub small muted">'+(n===1?'1 ponto sem parede':n+' pontos sem parede')+': veja em Pontos.</p>':'';
}
// tem falta (medida que falta) em algum lado do item
function medFrenteTemFalta(it){var b=it.bordas;return !!it.falta||(!!b&&Object.keys(b).some(function(k){return b[k]===false}))}
// o miniesquema das paredes, com o lado da letra pedida em traço grosso (contrato F1b, ponto 5)
function medEsquemaMini(letra){
  var lado={A:[16,16,48,16],B:[48,16,48,48],C:[16,48,48,48],D:[16,16,16,48]}[letra]||[0,0,0,0];
  return '<svg class="med-mini-svg" viewBox="0 0 64 64" width="64" height="64" aria-hidden="true"><rect class="med-mini-rect" x="16" y="16" width="32" height="32"/>'+
    '<line class="med-mini-lado" x1="'+lado[0]+'" y1="'+lado[1]+'" x2="'+lado[2]+'" y2="'+lado[3]+'"/>'+
    '<text x="32" y="8">A</text><text x="56" y="32">B</text><text x="32" y="56">C</text><text x="8" y="32">D</text></svg>';
}
// a frase dos cantos da parede (contrato F7, ponto 1): a mesma no cartão do desenho e na ficha completa
function medFrenteCantosFrase(cantos){return 'À esquerda: canto '+cantos.esq.canto+', parede '+esc(cantos.esq.parede)+'. À direita: canto '+cantos.dir.canto+', parede '+esc(cantos.dir.parede)+'.'}
// os avisos do desenho de uma parede (contrato F7, ponto 1): os mesmos na ficha completa e no cartão; a tira "Sem medida" fica com cada tela
function medFrenteAvisos(c,letra,fr,d){
  var L=esc(letra),av=[],P='<p class="med-sub small muted">';
  if(c.paredes==='croqui')av.push(P+'As medidas desta parede estão no desenho do Axiordos. Aqui valem a distância do canto esquerdo e a altura digitadas.</p>');
  else if(fr.largura===null)av.push(P+'Parede '+L+' ainda sem medida: o desenho mostra só o que foi marcado.</p>');
  if(fr.altura===null)av.push(P+'Altura ainda não medida.</p>');
  if(fr.itens.some(medFrenteTemFalta))av.push(P+'Tracejado é medida que falta.</p>');
  if((d.canos||[]).some(function(cn){return cn.caminhos.some(function(cm){return cm.trechos.length>0})}))av.push(P+'Faixa tracejada: caminho provável da tubulação, como foi informado. Não fure sem conferir. <b>Sem faixa não quer dizer que está livre.</b></p>');
  return av;
}
// cantos, desenho, avisos e a frase dos pontos sem parede (contrato F1b, ponto 4)
function medFrenteDesenhoHTML(c,letra,item,escolha,marca){
  var g=medFrenteDesenho(c,letra),fr=g.fr,d=g.d,cantos=medContas.frente.cantosDaParede(c,letra),L=esc(letra),h='',av,P='<p class="med-sub small muted">';
  // o desenho que está na tela: o toque usa este, não refaz (B1)
  if(S.med)S.med.frenteDes={letra:letra,d:d};
  if(cantos)h+='<div class="med-frente-cantos">'+medEsquemaMini(letra)+P+'Parede '+L+', de quem olha de dentro. '+medFrenteCantosFrase(cantos)+'</p></div>';
  else h+=P+'Parede '+L+': canto esquerdo e canto direito, de quem olha de dentro.</p>';
  h+=medFrenteSvgHTML(letra,fr,d,item,marca);
  av=medFrenteAvisos(c,letra,fr,d);
  if(fr.semMedida.length)av.push('<p class="med-sub small med-frente-sem">Sem medida: '+fr.semMedida.map(function(id){var t=g.tt[id];return t?'<button class="btn" type="button" data-action="med-frente-abre" data-item="'+esc(id)+'" aria-pressed="'+(id===item?'true':'false')+'">'+esc(t.titulo)+'</button>':esc(id)}).join(' ')+'</p>');
  if(!item&&!escolha){
    if(S.canWrite)av.push(P+(d.itens.length?'Toque num item para ver as medidas dele, ou num lugar vazio para marcar um ponto.':'Toque no desenho para marcar um ponto.')+'</p>');
    else if(d.itens.length)av.push(P+'Toque num item para ver as medidas dele.</p>');
  }
  return h+av.join('')+medFrentePontosSemHTML(c);
}
// o SVG da parede de frente (contrato F1b, ponto 5): contorno, medidas, itens e siglas, nessa ordem
function medFrenteSvgHTML(letra,fr,d,item,marca,parado){
  var mo=d.moldura,xe=medFr1(mo.x),xd=medFr1(mo.x+mo.w),yt=medFr1(mo.y),yp=medFr1(mo.y+mo.h),s='',sg='',n=d.itens.length;
  s+='<rect class="med-f-parede" x="'+xe+'" y="'+yt+'" width="'+mo.w+'" height="'+mo.h+'"/>';
  s+='<line class="med-f-borda" x1="'+xe+'" y1="'+yp+'" x2="'+xd+'" y2="'+yp+'"/>';
  s+='<line class="med-f-borda" x1="'+xe+'" y1="'+yp+'" x2="'+xe+'" y2="'+yt+'"/>';
  s+='<line class="med-f-borda'+(fr.altura===null?' falta':'')+'" x1="'+xe+'" y1="'+yt+'" x2="'+xd+'" y2="'+yt+'"/>';
  if(fr.largura===null){
    var zz=[];for(var k=0;k<=12;k++)zz.push((k===0||k===12?xd:(k%2?xd-4:xd+4))+','+medFr1(yt+k*mo.h/12));
    s+='<polyline class="med-f-borda" points="'+zz.join(' ')+'"/>';
  }else s+='<line class="med-f-borda" x1="'+xd+'" y1="'+yp+'" x2="'+xd+'" y2="'+yt+'"/>';
  if(fr.largura!==null)s+='<text class="med-f-cota" x="'+medFr1(xe+mo.w/2)+'" y="'+medFr1(yp+16)+'">'+esc(fr.largura)+' mm</text>';
  if(fr.altura!==null){var cx=medFr1(xe-10),cy=medFr1(yt+mo.h/2);s+='<text class="med-f-cota" x="'+cx+'" y="'+cy+'" transform="rotate(-90 '+cx+' '+cy+')">'+esc(fr.altura)+' mm</text>'}
  // faixas e textos da tubulação (contrato F5d, ponto 1): as faixas entram depois dos retângulos e antes das linhas e pontos; os textos antes das siglas
  var cn=medFrenteCanosHTML(d,fr);sg=cn.textos;
  // retângulos: os que faltam medida vão por baixo; dentro de cada grupo, o maior por baixo; empate pelo id (d.itens fica como está)
  d.itens.filter(function(it){return it.forma==='ret'}).sort(function(a,b){return ((b.falta?1:0)-(a.falta?1:0))||((b.w*b.h)-(a.w*a.h))||(a.id<b.id?-1:(a.id>b.id?1:0))}).forEach(function(it){s+=medFrenteItemHTML(it,item,parado)});
  s+=cn.faixas;
  [['linhaV','linhaH'],['ponto']].forEach(function(gr){d.itens.forEach(function(it){if(gr.indexOf(it.forma)>=0)s+=medFrenteItemHTML(it,item,parado)})});
  d.itens.forEach(function(it){var t=it.sigla;if(t.risco)sg+='<line class="med-f-risco" x1="'+t.risco.x1+'" y1="'+t.risco.y1+'" x2="'+t.risco.x2+'" y2="'+t.risco.y2+'"/>';sg+='<text class="med-f-sigla'+(it.passa?' passa':'')+'" x="'+t.x+'" y="'+t.y+'"'+(parado?'':' data-frente-sigla="'+esc(it.id)+'"')+'>'+esc(t.texto)+'</text>'});
  // a marca do toque: só da tela, depois dos itens e antes das siglas (contrato F3a, ponto 5)
  var mk='';
  if(marca&&marca.letra===letra){var mx=medFr1(mo.x+marca.fx*mo.w),my=medFr1(mo.y+marca.fy*mo.h);mk='<g class="med-f-marca" aria-hidden="true"><circle cx="'+mx+'" cy="'+my+'" r="9"/><line x1="'+(mx-6)+'" y1="'+my+'" x2="'+(mx+6)+'" y2="'+my+'"/><line x1="'+mx+'" y1="'+(my-6)+'" x2="'+mx+'" y2="'+(my+6)+'"/></g>'}
  return '<svg class="med-frente-svg'+(parado?' med-frente-parado':'')+'"'+(parado?'':' id="med-frente-svg" data-action="med-frente-toque"')+' viewBox="0 0 360 '+d.altura+'" role="img" aria-label="Parede '+esc(letra)+' de frente, '+(n===0?'sem itens':'com '+n+(n===1?' item':' itens'))+'">'+s+mk+sg+'</svg>';
}
function medFr1(v){return Math.round(v*10)/10}
// as faixas da tubulação (contrato F5, ponto 5): uma polyline por sequência de trechos 'ok'; o trecho que falta ou que passa da parede é uma linha com texto ao lado
function medFrenteCanosHTML(d,fr){
  var s='',sg='',mo=d.moldura,ocup=(d.itens||[]).map(function(it){return it.sigla});
  // as cotas que a tela escreve (mesmas contas de medFrenteSvgHTML) também são obstáculo do rótulo (contrato F5d, ponto 2)
  if(fr.largura!==null)ocup.push({x:medFr1(medFr1(mo.x)+mo.w/2),y:medFr1(medFr1(mo.y+mo.h)+16),w:(fr.largura+' mm').length*6.4+6,h:14});
  if(fr.altura!==null)ocup.push({x:medFr1(medFr1(mo.x)-10),y:medFr1(medFr1(mo.y)+mo.h/2),w:14,h:(fr.altura+' mm').length*6.4+6});
  (d.canos||[]).forEach(function(cn){
    var tp=String(cn.tipo||''),base;
    if(!/^[a-z_]+$/.test(tp))tp='outro';
    base='med-f-cano med-f-cano-'+tp;
    cn.caminhos.forEach(function(cm){
      var run=null;
      cm.trechos.forEach(function(t){
        var a=t.x1+','+t.y1,b=t.x2+','+t.y2;
        if(t.estado==='ok'){
          if(run&&run.ult===a){run.pts.push(b);run.ult=b}
          else{if(run)s+=medCanoPoli(base,run.pts);run={pts:[a,b],ult:b}}
          return;
        }
        if(run){s+=medCanoPoli(base,run.pts);run=null}
        if(t.x1===t.x2&&t.y1===t.y2)return;
        var passa=t.estado==='passa',texto=passa?'passa da parede?':'curva: medida?',r=medCanoRotulo(t,texto,ocup,mo);
        s+='<line class="'+base+' '+(passa?'passa':'falta')+'" x1="'+t.x1+'" y1="'+t.y1+'" x2="'+t.x2+'" y2="'+t.y2+'"/>';
        sg+='<text class="med-f-cano-txt'+(passa?' passa':'')+'" x="'+medFr1(r.x)+'" y="'+medFr1(r.y)+'" text-anchor="'+r.an+'">'+texto+'</text>';
      });
      if(run)s+=medCanoPoli(base,run.pts);
    });
  });
  return {faixas:s,textos:sg};
}
// o rótulo de um trecho sem cobrir outro rótulo nem sigla (contrato F5c): a primeira posição que cabe na parede (x de 0 a 360) e não cobre o que já está em `ocup`; se nenhuma cabe, a de sempre. A caixa escolhida entra em `ocup`
function medCanoRotulo(t,texto,ocup,mo){
  var w=texto.length*6.4+6,h=14,vert=t.x1===t.x2,fr=[0.5,0.25,0.75,0.1,0.9],cand=[],pega=null,k,j;
  if(vert){
    // em pé: o lado da direita primeiro, salvo quando o trecho está depois da metade da parede (x maior que 250)
    var lados=t.x1>250?[-1,1]:[1,-1];
    lados.forEach(function(sn){fr.forEach(function(f){var px=t.x1+(t.x2-t.x1)*f,py=t.y1+(t.y2-t.y1)*f,x=px+9*sn;cand.push({x:x,y:py,an:sn>0?'start':'end',cx:sn>0?x+w/2:x-w/2,cy:py})})});
  }else{
    // deitado: em cima do trecho primeiro, embaixo depois; o rótulo fica dentro da moldura (se cabe nela), para não cobrir a cota da altura
    var lo=mo.w>=w?mo.x+w/2:w/2,hi=mo.w>=w?mo.x+mo.w-w/2:360-w/2;
    [-12,12].forEach(function(dy){fr.forEach(function(f){var px=t.x1+(t.x2-t.x1)*f,py=t.y1+(t.y2-t.y1)*f;px=Math.min(hi,Math.max(lo,px));cand.push({x:px,y:py+dy,an:'middle',cx:px,cy:py+dy})})});
  }
  for(k=0;k<cand.length&&!pega;k++){
    var c=cand[k],ok=c.cx-w/2>=0&&c.cx+w/2<=360;
    for(j=0;ok&&j<ocup.length;j++){var o=ocup[j];if(Math.abs(c.cx-o.x)<(w+o.w)/2&&Math.abs(c.cy-o.y)<(h+o.h)/2)ok=false}
    if(ok)pega=c;
  }
  pega=pega||cand[0];
  ocup.push({x:pega.cx,y:pega.cy,w:w,h:h});
  return {x:pega.x,y:pega.y,an:pega.an};
}
function medCanoPoli(base,pts){return '<polyline class="'+base+'" points="'+pts.join(' ')+'"/>'}
// um item no desenho: retângulo com as bordas (tracejada quando falta), linha ou ponto (contrato F1b, ponto 5)
function medFrenteItemHTML(it,aberto,parado){
  var cl=String(it.tipo||it.t||''),b=it.bordas||{},g;
  if(!/^[a-z_]+$/.test(cl))cl='outro';
  g='<g class="med-f-item med-f-'+cl+(it.passa?' passa':'')+(it.id===aberto?' aberto':'')+'"'+(parado?'':' data-frente-item="'+esc(it.id)+'"')+'>';
  if(it.forma==='ret')g+='<rect class="med-f-ret" x="'+it.x+'" y="'+it.y+'" width="'+it.w+'" height="'+it.h+'"/>'+
    '<line class="med-f-lado'+(b.topo===false?' falta':'')+'" x1="'+it.x1+'" y1="'+it.y1+'" x2="'+it.x2+'" y2="'+it.y1+'"/>'+
    '<line class="med-f-lado'+(b.base===false?' falta':'')+'" x1="'+it.x1+'" y1="'+it.y2+'" x2="'+it.x2+'" y2="'+it.y2+'"/>'+
    '<line class="med-f-lado'+(b.esq===false?' falta':'')+'" x1="'+it.x1+'" y1="'+it.y1+'" x2="'+it.x1+'" y2="'+it.y2+'"/>'+
    '<line class="med-f-lado'+(b.dir===false?' falta':'')+'" x1="'+it.x2+'" y1="'+it.y1+'" x2="'+it.x2+'" y2="'+it.y2+'"/>';
  else if(it.forma==='ponto')g+='<circle class="med-f-ponto" cx="'+it.x+'" cy="'+it.y+'" r="5"/>';
  else g+='<line class="med-f-lado falta" x1="'+it.x1+'" y1="'+it.y1+'" x2="'+it.x2+'" y2="'+it.y2+'"/>';
  return g+'</g>';
}
// troca o desenho sozinho (contrato F1b, ponto 8); se a aba, o número de abas ou o cartão mudou, marca a ficha como suja: o redesenho da ficha espera o foco e o toque acabarem (medEstrutura(false)), e o desenho sai já
function medFrenteAtualiza(){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,el=document.getElementById('med-frente-desenho');
  if(!c||!el||medSemCopia())return;
  var e=medFrenteEstado(c),ap=document.querySelector('#med-frente .med-aba[aria-pressed="true"]'),
    trocou=(ap?ap.dataset.letra:'')!==e.letra||document.querySelectorAll('#med-frente .med-aba').length!==e.letras.length||!!document.getElementById('med-frente-cartao')!==!!e.item||!!document.getElementById('med-frente-escolha')!==!!e.esc;
  if(trocou){S.med.sujo=true;setTimeout(function(){medEstrutura(false)},0)}
  // B6: a aba ativa é sempre a da letra do desenho que vai ser desenhado
  var abas=document.querySelectorAll('#med-frente .med-aba');
  for(var i=0;i<abas.length;i++)abas[i].setAttribute('aria-pressed',abas[i].dataset.letra===e.letra?'true':'false');
  // B5: a página não pula quando o desenho muda de altura: a referência é o campo em foco, ou o que vem depois do desenho (se o desenho está fora da vista, para cima)
  var pn=el.closest('.panel'),a=document.activeElement,ref=null;
  if(pn&&a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)&&pn.contains(a)&&!el.contains(a))ref=a;
  else if(pn&&el.getBoundingClientRect().bottom<pn.getBoundingClientRect().top){var sec=document.getElementById('med-sec-frente');ref=el.nextElementSibling||(sec?sec.nextElementSibling:null)}
  var antes=ref?ref.getBoundingClientRect().top:0;
  medSetHTML(el,medFrenteDesenhoHTML(c,e.letra,e.item,e.esc,e.marca));
  if(ref&&pn){var dif=ref.getBoundingClientRect().top-antes;if(dif)pn.scrollTop+=dif}
}
// as três ações da frente: sem cômodo aberto ou com a cópia perdida, não fazem nada (contrato F1b, ponto 7)
function medFrenteAba(el){
  var m=S.med;if(!m||!m.comodoId||medSemCopia())return;
  if(!m.frente)m.frente={letra:'',item:'',esc:null,marca:null};
  var l=el.dataset.letra;
  medGravaAberto();
  m.frente.letra=l;medCanoZeraSe(m,'');m.frente.item='';m.frente.esc=null;m.frente.marca=null;
  medEstrutura(true);
  var bs=document.querySelectorAll('#med-frente .med-aba');
  for(var i=0;i<bs.length;i++)if(bs[i].dataset.letra===l){if(bs[i].focus)bs[i].focus({preventScroll:true});break}
}
// x, y e raio do toque em unidades do desenho (largura 360), a partir da tela (contrato F1f, ponto 1)
function medFrentePosicao(e){
  var svg=document.getElementById('med-frente-svg');if(!svg)return null;
  var r=svg.getBoundingClientRect();if(!r.width)return null;
  var k=360/r.width;
  return {x:(e.clientX-r.left)*k,y:(e.clientY-r.top)*k,raio:22*k};
}
// no pointerdown sobre o desenho guarda onde o dedo encostou e o desenho que estava na tela (contrato F1f, ponto 1)
function medFrenteEncosta(e){
  var m=S.med;if(!m)return;
  m.frenteEnc=null;
  if(!e.target||!e.target.closest||!e.target.closest('#med-frente-svg')||!m.frenteDes)return;
  var p=medFrentePosicao(e);if(!p)return;
  m.frenteEnc={x:p.x,y:p.y,raio:p.raio,des:m.frenteDes,t:Date.now()};
}
function medFrenteToque(e){
  var m=S.med;if(!m||!m.comodoId||medSemCopia())return;
  var c=medComodo(m.comodoId),svg=document.getElementById('med-frente-svg');
  if(!c||!svg)return;
  var st=medFrenteEstado(c),r=svg.getBoundingClientRect();if(!r.width)return;
  // F1f, ponto 1: se o dedo desceu no desenho há menos de 3 s, vale o lugar e o desenho de então (medFrenteEncosta)
  var enc=m.frenteEnc;m.frenteEnc=null;
  var usa=!!enc&&Date.now()-enc.t<3000,p=usa?enc:medFrentePosicao(e);if(!p)return;
  // B1: o toque usa o desenho que está na tela (guardado ao desenhar); se a aba não é a mesma, não faz nada
  var fd=usa?enc.des:m.frenteDes,ap=document.querySelector('#med-frente .med-aba[aria-pressed="true"]');
  if(!fd||!ap||ap.dataset.letra!==fd.letra)return;
  var mo=fd.d.moldura,ids=medContas.frente.itensNoToque(fd.d,p.x,p.y,p.raio).filter(function(x){return medFrenteOk(c,x)});
  // a marca é só o lugar tocado, como fração da moldura (0 a 1); o toque não vira medida
  var marca={letra:fd.letra,fx:mo.w?medFrenteFracao((p.x-mo.x)/mo.w):0,fy:mo.h?medFrenteFracao((p.y-mo.y)/mo.h):0};
  // nenhum item: fora da moldura por mais que o raio, nada; quem só lê, nada; cômodo cheio, aviso; senão, a escolha do tipo
  if(!ids.length){
    if(p.x<mo.x-p.raio||p.x>mo.x+mo.w+p.raio||p.y<mo.y-p.raio||p.y>mo.y+mo.h+p.raio)return;
    if(!S.canWrite)return;
    if(medItensVivos(c)>=MED_LIMITE_ITENS){toast('Este cômodo chegou a 200 itens. Crie outro cômodo para continuar.');return}
    medGravaAberto();
    medCanoZeraSe(m,'');m.frente.item='';m.frente.esc={modo:'tipo'};m.frente.marca=marca;
    medFrenteMostra();
    return;
  }
  // dois ou mais: lista curta
  if(ids.length>1){
    medGravaAberto();
    medCanoZeraSe(m,'');m.frente.item='';m.frente.esc={modo:'lista',ids:ids};m.frente.marca=marca;
    medFrenteMostra();
    return;
  }
  // um: abre o item (se já está aberto, nada)
  if(ids[0]===st.item)return;
  medGravaAberto();
  medCanoZeraSe(m,ids[0]);m.frente.item=ids[0];m.frente.esc=null;m.frente.marca=null;
  medFrenteMostra();
}
