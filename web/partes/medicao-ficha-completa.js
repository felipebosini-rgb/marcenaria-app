// título do cartão, sem a parede: "Janela 1", "Parede B", "Altura 2", "Diagonal 1-3"
// ficha inteira (contrato M5, E4a): janela só de leitura com todos os cômodos do projeto; sem fotos e sem "Abrir cômodo" (são da E4b)
function medOrdena(lista){return lista.slice().sort(function(x,y){return (Number(x.ordem)||0)-(Number(y.ordem)||0)||String(x.nome||'').localeCompare(String(y.nome||''),'pt-BR')})}
// título de cada item vivo do cômodo, com o número por tipo, na ordem do documento (a mesma dos cartões); não usa S.med
function medTitulos(c){
  var out={},cont={};
  Object.keys(c).forEach(function(k){
    var it=c[k],t,tp,chave,rot;
    if(k.indexOf('i_')!==0||!it||typeof it!=='object'||Array.isArray(it)||it.apagado===true)return;
    t=it.t;tp=it.tipo||'';
    if(t==='parede')out[k]='Parede '+k.slice(-1).toUpperCase();
    else if(t==='diagonal')out[k]='Diagonal '+k.slice(-3).replace('_','-');
    else if(t==='vao'||t==='ponto'){chave=t+'|'+tp;cont[chave]=(cont[chave]||0)+1;out[k]=t==='vao'?medTituloVao(tp,cont[chave]):medTituloPonto(tp,cont[chave])}
    else{rot={altura:'Altura',obstaculo:'Obstáculo',nota:'Anotação',foto:'Foto'}[t];if(rot){cont[t]=(cont[t]||0)+1;out[k]=rot+' '+cont[t]}}
  });
  return out;
}
function medFichaV(v){return v===null||v===undefined||v===''?'—':esc(String(v))}
function medFichaNums(it){return ['comp','compBaixo','compAlto'].map(function(f){return medValorDe(it,f)}).filter(function(v){return typeof v==='number'})}
function medFichaTab(cols,linhas){
  return '<div class="tbl-wrap"><table class="tbl"><thead><tr>'+cols.map(function(x){return '<th>'+esc(x)+'</th>'}).join('')+'</tr></thead><tbody>'+linhas.map(function(l){return '<tr>'+l.map(function(v){return '<td>'+v+'</td>'}).join('')+'</tr>'}).join('')+'</tbody></table></div>';
}
// tabela de um tipo de item (altura, vão, ponto, obstáculo, anotação): Item é o título; os campos seguem a ordem das colunas
function medFichaItens(c,tits,t,titulo,cols,campos){
  var ids=medIdsDo(c,t);
  if(!ids.length)return '';
  return '<h4>'+esc(titulo)+'</h4>'+(['vao','ponto','obstaculo'].indexOf(t)>=0?'<p class="small muted">Esquerda e direita são de quem olha a parede de dentro do cômodo.</p>':'')+
    medFichaTab(['Item'].concat(cols),ids.map(function(id){
      return [esc(tits[id]||'Item')].concat(campos.map(function(f){if(f==='cano')return medFichaCano(c,id);var v=medValorDe(c[id],f);if(f==='abre')v=medRotulo(MED_ABRE,v)||v;return medFichaV(v)}));
    }));
}
// ressalvas da conferência na ficha inteira (contrato M5, E5a): o texto como a pessoa escreveu, sem negrito
function medFichaRessalvas(c){
  var rs=c.estado==='conferida'&&c.conferencia&&Array.isArray(c.conferencia.ressalvas)?c.conferencia.ressalvas:[];
  return rs.length?'<h4>Ressalvas</h4><ul>'+rs.map(function(r){return '<li>'+esc(medRessalvaTxt(c,r))+'</li>'}).join('')+'</ul>':'';
}
// lista com "e" antes da última (as curvas da coluna Tubulação)
function medListaE(xs){return xs.length<2?xs.join(''):xs.slice(0,-1).join(', ')+' e '+xs[xs.length-1]}
// a coluna Tubulação de um ponto (contrato F7, ponto 2): uma linha por caminho, com as curvas 'ok' e o aviso de quem passa da parede; sem cano "—"; cano que não se lê, a frase; tudo escapado
function medFichaCano(c,id){
  var it=c[id],lc=medContas.frente.leCano(it.cano);
  if(lc===null)return esc('não foi possível ler');
  if(!lc.caminhos.length)return '—';
  var par=it.parede?medContas.frente.paredeDeFrente(c,it.parede):null,tub=medContas.frente.tubulacaoDoPonto(it,par),pedacos=lc.texto.split('+');
  var linhas=lc.caminhos.map(function(t,i){
    var txt=medContas.frente.canoPorExtenso(pedacos[i]),cm=tub.caminhos[i],cv=cm?cm.curvas:[],oks=cv.filter(function(x){return x.estado==='ok'}).map(function(x){return 'a '+x.mm+' do '+(x.eixo==='piso'?'piso':'canto esquerdo')});
    txt=txt.charAt(0).toUpperCase()+txt.slice(1)+'.';
    if(oks.length)txt+=(oks.length===1?' Curva: ':' Curvas: ')+medListaE(oks)+'.';
    if(cv.some(function(x){return x.estado==='passa'}))txt+=' Confira: passa da parede.';
    return esc(txt);
  }).join('<br>');
  // o ponto fora da parede (contrato F7b, item 2): a frase do cartão, uma vez, no fim da célula
  return tub.estado==='fora'?linhas+' '+esc(MED_FORA_PAREDE):linhas;
}
// as siglas e os títulos da ficha (contrato F7b, item 1): a sigla da tabela com o número do título ("AF1", "J1", "OB1"); não depende da seleção da tela
function medFichaTitulosFrente(c,tits){
  var out={};
  medIdsDo(c,'vao').concat(medIdsDo(c,'ponto'),medIdsDo(c,'obstaculo')).forEach(function(id){
    var t=tits[id]||'',m=/(\d+)$/.exec(t),n=m?m[1]:'';
    out[id]={titulo:t,sigla:medContas.frente.siglaDoItem(c[id])+n,n:n};
  });
  return out;
}
// as paredes de frente na ficha completa (contrato F7, ponto 1): só as que têm vão, ponto ou obstáculo vivo; sem nenhuma, nada (nem o título)
// (contrato F7b, itens 1 e 3): as siglas vêm de medFichaTitulosFrente; a parede com ponto e sem faixa ganha o aviso "Sem faixa"
function medFichaFrentesHTML(c,tits){
  var itens=medIdsDo(c,'vao').concat(medIdsDo(c,'ponto'),medIdsDo(c,'obstaculo')),tt=medFichaTitulosFrente(c,tits);
  var letras=medFrenteLetras(c).filter(function(l){return itens.some(function(id){return c[id].parede===l})});
  if(!letras.length)return '';
  return '<h4>Paredes de frente</h4>'+letras.map(function(l){
    var g=medFrenteDesenho(c,l,tt),cantos=medContas.frente.cantosDaParede(c,l),av=medFrenteAvisos(c,l,g.fr,g.d),sem=g.fr.semMedida.map(function(id){return g.tt[id]?g.tt[id].titulo:id});
    var pontos=medIdsDo(c,'ponto').some(function(id){return c[id].parede===l}),faixa=(g.d.canos||[]).some(function(cn){return cn.caminhos.some(function(cm){return cm.trechos.length>0})});
    if(pontos&&!faixa)av.push('<p class="med-sub small muted"><b>Sem faixa não quer dizer que está livre.</b></p>');
    if(sem.length)av.push('<p class="med-sub small med-frente-sem">Sem medida: '+esc(sem.join(', '))+'</p>');
    return '<div class="med-ficha-frente"><p class="med-ficha-frente-t"><b>Parede '+esc(l)+'</b>, de quem olha de dentro.'+(cantos?' '+medFrenteCantosFrase(cantos):'')+'</p>'+medFrenteSvgHTML(l,g.fr,g.d,'',null,true)+av.join('')+'</div>';
  }).join('');
}
// um cômodo da ficha: paredes, diagonais, alturas, vãos, pontos, obstáculos, anotações e os avisos de conferência (sem fotos: E4b)
function medFichaComodoHTML(c,folha){
  var tits=medTitulos(c),conf=medConferencia(c,tits),sl=medSelo(c),a=c.acabamento||{},quatro=c.forma==='quatro',croqui=c.paredes==='croqui',letras=medLetras(c),partes=[],dg,al,mins,pl;
  partes.push('<p class="med-acab">Paredes: '+(a.paredes==='acabadas'?'acabadas':'falta revestir')+' · Piso: '+(a.piso==='acabado'?'acabado':'falta o piso')+'</p>');
  if(quatro&&!croqui)partes.push(medEsquemaHTML());
  if(croqui)partes.push('<div class="med-esq"><p class="med-sub small muted">As medidas das paredes deste cômodo estão no desenho do Axiordos.</p>'+(quatro?medEsquemaHTML():'')+'</div>');
  partes.push(medFichaFrentesHTML(c,tits));
  if(!croqui){
    // quatro paredes: sempre A a D, com ou sem medida (contrato M5, B1); outra forma: a parede com medida ou só com observação
    pl=letras.filter(function(l){if(quatro&&'ABCD'.indexOf(l)>=0)return true;var it=c[medChaveParede(l)]||{};return medFichaNums(it).length>0||!medValorVazio(medValorDe(it,'obs'))});
    if(pl.length)partes.push('<h4>Paredes</h4>'+medFichaTab(['Parede','A 1 m do piso','Junto ao piso','Junto ao teto','Vão mínimo','Observação'],pl.map(function(l){
      var it=c[medChaveParede(l)]||{},ns=medFichaNums(it);
      return [esc(l),medFichaV(medValorDe(it,'comp')),medFichaV(medValorDe(it,'compBaixo')),medFichaV(medValorDe(it,'compAlto')),ns.length?'<b>'+Math.min.apply(null,ns)+'</b>':'—',medFichaV(medValorDe(it,'obs'))];
    })));
  }
  if(quatro&&!croqui){
    dg=[['Diagonal 1-3','i_diagonal_1_3'],['Diagonal 2-4','i_diagonal_2_4']].filter(function(x){return medFichaNums(c[x[1]]).length>0});
    if(dg.length)partes.push('<h4>Diagonais</h4>'+medFichaTab(['Diagonal','Medida (mm)'],dg.map(function(x){return [esc(x[0]),medFichaV(medValorDe(c[x[1]],'comp'))]})));
    if(conf.esquadro.length)partes.push(medConfHTML(conf.esquadro));
  }
  al=medIdsDo(c,'altura');
  if(al.length){
    mins=al.map(function(id){return medValorDe(c[id],'comp')}).filter(function(v){return typeof v==='number'});
    partes.push(medFichaItens(c,tits,'altura','Altura do piso ao teto',['Medida (mm)','Onde'],['comp','onde'])+(al.length>1&&mins.length?'<p><b>Altura mínima: '+Math.min.apply(null,mins)+' mm.</b></p>':''));
  }
  partes.push(medFichaItens(c,tits,'vao','Portas e janelas',['Parede','Do canto esquerdo','Largura','Até o canto direito','Altura','Peitoril','Guarnição','Abre para'],['parede','dist','largura','resto','altura','peitoril','guarnicao','abre']));
  partes.push(medFichaItens(c,tits,'ponto','Pontos',['Parede','Do canto esquerdo ao centro','Do piso ao centro','Tubulação','Observação'],['parede','dist','altura','cano','obs']));
  partes.push(medFichaItens(c,tits,'obstaculo','Vigas, pilares e outros',['O que é','Parede','Do canto esquerdo','Largura','Do piso até a peça','Altura da peça','Quanto sai'],['desc','parede','dist','largura','alturaPiso','altura','sai']));
  partes.push(medFichaItens(c,tits,'nota','Anotações',['Texto'],['texto']));
  if(conf.avisos.length)partes.push('<h4>Avisos de conferência</h4>'+medConfHTML(conf.avisos));
  if(medIdsDo(c,'foto').length)partes.push(medFichaFotos(c,folha));
  if(!folha)partes.push('<div class="card-actions"><button class="btn sm" type="button" data-action="med-vista-comodo" data-p="'+esc(c.projetoId||'')+'" data-id="'+esc(c.id)+'">Abrir cômodo</button></div>');
  if(medItensVivos(c)===0)partes.push('<p class="med-vazio">Sem medidas ainda.</p>');
  return '<section class="med-sec med-ficha-c" data-c="'+esc(c.id)+'"><h3>'+esc(c.nome||'Cômodo')+'</h3><p><span class="badge '+sl.cls+'">'+esc(sl.txt)+'</span> <span class="small muted">'+esc(medSeloDet(c))+'</span></p>'+medFichaRessalvas(c)+partes.join('')+'</section>';
}
// a ficha de todos os cômodos do projeto, em ordem; medidas deste aparelho ainda não gravadas são avisadas
function medFichaHTML(pid,folha){
  var vivos=medOrdena(medComodosVivos(pid)),pend=!folha&&vivos.some(function(x){return !!(window.KlNet&&KlNet.pendente&&KlNet.pendente('medicoes',x.id))});
  var corpo=vivos.length?vivos.map(function(x){return medFichaComodoHTML(x,folha)}).join(''):'<p class="med-vazio">'+(S.lida.medicoes?'Nenhum cômodo medido ainda.':'Ainda não recebi as medições do servidor.')+'</p>';
  if(pend)corpo='<p class="med-faixa">Há medidas deste aparelho que ainda não subiram.</p>'+corpo;
  return '<p class="small muted">Medidas em milímetros.</p>'+corpo;
}
// janela só de leitura com a ficha inteira (contrato M5, E4a, pontos 4 e 5)
function medVistaAbre(pid){
  var p=projById(pid);
  openModal('<h2>Ficha de medição</h2><p class="small muted">'+esc(p?p.nome:'Projeto')+(p?' · '+esc(nomeCliente(p.clienteId)):'')+'</p>'+
    '<div id="med-vista" data-p="'+esc(pid)+'"></div>'+
    '<div class="actions"><span id="med-vista-imp">'+medVistaBotoes(pid)+'</span><span class="sp"></span><button type="button" class="btn primary" data-action="close-modal">Fechar</button></div>');
  medVistaToqueOn=false;medVistaRele();
  var caixa=$('#modal .modal');if(caixa)caixa.classList.add('modal-larga');
}
// ponto 6 (E4b): a janela acompanha o dado; redesenha só o miolo, a rolagem da caixa fica. Projeto excluído fecha a janela.
function medVistaRele(){
  var el=document.getElementById('med-vista');if(!el)return;
  var pid=el.dataset.p;
  if(S.lida.projetos&&!projById(pid)){closeModal();toast('Este projeto foi excluído.');return}
  // toque em curso dentro da janela: a troca fica para depois do toque (contrato M5, B2)
  if(medVistaToqueOn){medVistaPendente=true;return}
  var vivos=medOrdena(medComodosVivos(pid)),pend=medFichaPend(pid),secs=medVistaSecoes(el),
    mesma=vivos.length>0&&el.dataset.pend===String(pend)&&secs.length===vivos.length&&vivos.every(function(x,i){return secs[i].getAttribute('data-c')===x.id});
  if(mesma)vivos.forEach(function(x,i){medFichaSecaoSet(secs[i],x)});
  else{
    // ordem ou lista de cômodos diferente, ou o aviso de medida não gravada mudou: a ficha inteira é refeita
    el.removeAttribute('data-sig');el.dataset.pend=String(pend);
    medSetHTML(el,medFichaHTML(pid));
    medVistaSecoes(el).forEach(function(s){var c=medComodo(s.getAttribute('data-c'));if(c)s.setAttribute('data-sig',medFichaComodoHTML(c))});
  }
  var im=document.getElementById('med-vista-imp');if(im)medSetHTML(im,medVistaBotoes(pid));
}
// as seções de cômodo da ficha (filhos diretos de #med-vista)
function medVistaSecoes(el){return Array.prototype.filter.call(el.children,function(s){return s.hasAttribute('data-c')})}
function medFichaPend(pid){return medComodosVivos(pid).some(function(x){return !!(window.KlNet&&KlNet.pendente&&KlNet.pendente('medicoes',x.id))})}
// troca a seção de um cômodo só se o que ela mostra mudou; as tabelas dela mantêm a rolagem lateral (contrato M5, B2)
function medFichaSecaoSet(sec,c){
  var h=medFichaComodoHTML(c);
  if(sec.getAttribute('data-sig')===h)return;
  var rol=Array.prototype.map.call(sec.querySelectorAll('.tbl-wrap'),function(w){return w.scrollLeft});
  var tmp=document.createElement('div');tmp.innerHTML=h;
  var nova=tmp.firstElementChild;nova.setAttribute('data-sig',h);
  sec.parentNode.replaceChild(nova,sec);
  Array.prototype.forEach.call(nova.querySelectorAll('.tbl-wrap'),function(w,i){if(rol[i])w.scrollLeft=rol[i]});
}
// toque na ficha inteira (contrato M5, B2): ao soltar, a janela atualiza o que ficou para trás
var medVistaToqueOn=false,medVistaPendente=false,medVistaSoltaT=null;
document.addEventListener('pointerdown',function(e){if(e.button>0)return;if(e.target&&e.target.closest&&e.target.closest('#modal')){clearTimeout(medVistaSoltaT);medVistaToqueOn=true;medVistaSoltaT=setTimeout(function(){medVistaToqueOn=false;if(medVistaPendente){medVistaPendente=false;medVistaRele()}},4000)}},true);
function medVistaSolta(){clearTimeout(medVistaSoltaT);medVistaSoltaT=setTimeout(function(){medVistaToqueOn=false;if(medVistaPendente){medVistaPendente=false;medVistaRele()}},350)}
document.addEventListener('pointerup',function(){if(medVistaToqueOn)medVistaSolta()});
document.addEventListener('pointercancel',function(){if(medVistaToqueOn)medVistaSolta()});
// quadro do Axiordos e cartão (contrato M5, E5b): o que falta conferir e as ressalvas; sem cômodo, nada
function medLinhaAx(pid){
  var vivos=medComodosVivos(pid);
  if(!vivos.length)return '';
  var n=vivos.length,nao=vivos.filter(function(c){return medSelo(c).txt==='Não conferida'}).length,com=vivos.filter(function(c){return medSelo(c).txt==='Conferida com ressalva'}).length,partes=[n===1?'1 cômodo':n+' cômodos'];
  if(nao)partes.push(nao===1?'1 não conferido':nao+' não conferidos');
  if(com)partes.push(com+' com ressalva');
  if(!nao&&!com)partes.push(n===1?'conferido':'conferidos');
  return '<p class="small">Medição: '+esc(partes.join(', '))+'</p><button class="btn sm" type="button" data-action="med-vista" data-p="'+esc(pid)+'">Abrir ficha</button>';
}
// o quadro acompanha a medição sem ser fechado
function medLinhaAxRele(){var el=document.getElementById('ax-med');if(!el)return;var q=el.closest('#ax-quadro');medSetHTML(el,q&&q.dataset.p?medLinhaAx(q.dataset.p):'')}
// selo da medição no cartão do projeto (contrato M5, E5b)
function medSeloCartao(pid){
  var vivos=medComodosVivos(pid);
  if(!vivos.length)return '';
  var nao=vivos.filter(function(c){return medSelo(c).txt==='Não conferida'}).length;
  if(nao)return badge('warn',nao===1?'1 não conferido':nao+' não conferidos');
  if(vivos.some(function(c){return medSelo(c).txt==='Conferida com ressalva'}))return badge('warn','com ressalva');
  return badge('ok','conferida');
}
// "Abrir cômodo" da ficha inteira: fecha a janela e abre o cômodo na ficha de medição
function medVistaAbreComodo(pid,id){
  closeModal();
  if(!S.med||S.med.projetoId!==pid)medAbre(pid);
  if(S.med&&medComodo(id))medAbreComodo(id);
}
// fotos da ficha inteira (só leitura): grade, legenda e parede; sem endereço, sem link
function medFotoCap(it,i){
  var par=it.parede?'Parede '+String(it.parede).toUpperCase():'',leg=String(it.legenda==null?'':it.legenda).trim();
  return [par,leg].filter(Boolean).join(' · ')||'Foto '+(i+1);
}
// fotos da ficha inteira (só leitura): grade, legenda e parede; sem endereço, sem link. Na folha (folha=true): sem link nem carregamento preguiçoso; folha='sem': legendas em lista
function medFichaFotos(c,folha){
  var ids=medIdsDo(c,'foto');
  if(folha==='sem')return '<h4>Fotos</h4><ul>'+ids.map(function(id,i){return '<li>'+esc(medFotoCap(c[id],i))+'</li>'}).join('')+'</ul>';
  return '<h4>Fotos</h4><div class="med-fotos-vista">'+ids.map(function(id,i){
    var it=c[id],u=blobUrl(it.foto),cap=medFotoCap(it,i),
      img='<img data-med-foto="'+esc(id)+'" alt="'+esc(cap)+'"'+(folha?'':' loading="lazy"')+' decoding="async" src="'+esc(u)+'">';
    return '<div class="med-foto-cartao">'+(u&&!folha?'<a href="'+esc(u)+'" target="_blank" rel="noopener">'+img+'</a>':img)+
      (folha?'':'<p class="med-foto-aviso small muted" role="status"></p>')+'<p class="small">'+esc(cap)+'</p></div>';
  }).join('')+'</div>';
}
// botões de impressão da ficha inteira: só com cômodo (contrato M5, E5a)
function medVistaBotoes(pid){
  if(!medComodosVivos(pid).length)return '';
  return '<button class="btn" type="button" data-action="med-imprimir">Imprimir</button> <button class="btn" type="button" data-action="med-imprimir" data-sem="1">Imprimir sem fotos</button>';
}
function medImprimeBotoes(){
  Array.prototype.forEach.call(document.querySelectorAll('#modal [data-action="med-imprimir"]'),function(b){b.disabled=false;b.textContent=b.dataset.sem==='1'?'Imprimir sem fotos':'Imprimir'});
}
// cabeçalho da folha da ficha: empresa (se houver), título, projeto, cliente e a hora da impressão
function medFolhaCabecalho(pid){
  var p=projById(pid);
  return (S.marca&&S.marca.nome?'<p class="small">'+esc(S.marca.nome)+'</p>':'')+
    '<h1>Ficha de medição</h1><p>Projeto: '+esc(p?p.nome:'Projeto')+(p?'<br>Cliente: '+esc(nomeCliente(p.clienteId)):'')+'<br>Impressa em '+custoQuandoTxt(new Date().toISOString())+'</p>';
}
// Imprimir da ficha inteira (contrato M5, E5a): a folha espera as fotos, até 15 s depois da última que terminou.
// Fechar a janela, closeModal ou outra impressão durante a espera cancela esta.
var MED_FOLHA_TOKEN=0;
function medImprime(el){
  var v=document.getElementById('med-vista');if(!v||el.disabled)return;
  var sem=el.dataset.sem==='1',tok=++MED_FOLHA_TOKEN,f,ims,feitas=0,ultimo=Date.now(),falhas=0,timer=null;
  medImprimeBotoes();
  f=folhaMonta(medFolhaCabecalho(v.dataset.p)+medFichaHTML(v.dataset.p,sem?'sem':true));
  ims=Array.prototype.slice.call(f.querySelectorAll('img[data-med-foto]'));
  function viva(){return tok===MED_FOLHA_TOKEN&&f.isConnected}
  function pronta(im){return im.complete||!im.getAttribute('src')}
  function acaba(){
    if(timer)clearInterval(timer);
    if(!viva())return;
    ims.forEach(function(im){
      if(!im.parentNode||(im.complete&&im.naturalWidth>0))return;
      var p=document.createElement('p');p.className='small muted';p.textContent='Foto não abriu.';
      im.parentNode.replaceChild(p,im);falhas++;
    });
    medImprimeBotoes();
    if(falhas)toast(falhas+(falhas===1?' foto não abriu e saiu':' fotos não abriram e saíram')+' só com a legenda.',true);
    folhaManda();
  }
  function passo(){
    if(!viva()){if(timer)clearInterval(timer);if(tok===MED_FOLHA_TOKEN)medImprimeBotoes();return}
    var n=ims.filter(pronta).length;
    if(n>feitas){feitas=n;ultimo=Date.now()}
    if(n===ims.length||Date.now()-ultimo>15000){acaba();return}
    el.disabled=true;el.textContent='Preparando '+n+' de '+ims.length+' fotos…';
  }
  if(!ims.length){acaba();return}
  timer=setInterval(passo,250);
  passo();
}
