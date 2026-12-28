/* ---------- medição da obra ---------- */
// Ficha de medição por cômodo (contrato M3a): botão no cartão do projeto, lista de cômodos, novo cômodo
// (a mesma janela edita), cabeçalho do cômodo e a faixa de situação. A ficha é uma camada própria (#ficha-med) e não
// usa #modal. Paredes, campo de medida, alturas, anotações e fotos (M3b) estão neste mesmo bloco.
var MED_LIMITE_COMODOS=20,MED_SUGESTOES=['Cozinha','Sala','Quarto','Suíte','Banheiro','Lavanderia','Varanda','Escritório'];
var MED_LETRAS='ABCDEFGH';
var MED_CAMPOS_ITEM={parede:['comp','compBaixo','compAlto','obs'],altura:['comp','onde'],nota:['texto'],diagonal:['comp'],vao:['parede','abre','dist','largura','altura','peitoril','resto','guarnicao'],ponto:['parede','dist','altura','obs','cano'],obstaculo:['desc','parede','dist','largura','alturaPiso','altura','sai']};
// campos que aceitam 0 (0 mm = 0 m). "altura" só aceita 0 no ponto. Quem decide é medZeroOk; o data-zero do campo sai dela (contrato M4a, ponto 2)
var MED_CAMPOS_ZERO={dist:1,peitoril:1,resto:1,guarnicao:1,alturaPiso:1};
function medZeroOk(t,campo){return !!MED_CAMPOS_ZERO[campo]||(t==='ponto'&&campo==='altura')}
// vão, ponto e obstáculo são avulsos: esvaziar um campo não os apaga (contrato M4a, ponto 9)
function medAvulso(t){return t==='vao'||t==='ponto'||t==='obstaculo'}
var MED_SUGESTOES_OBST=['Viga','Pilar','Rebaixo','Quadro de luz','Rodapé'];
// listas de escolha de vão e ponto (valores iguais aos de servidor/medicao.js, ENUM_TIPO e ABRE)
var MED_TIPOS_VAO=[['porta','Porta'],['janela','Janela'],['vao','Vão livre']];
var MED_TIPOS_PONTO=[['agua_fria','Água fria'],['agua_quente','Água quente'],['registro_agua','Registro de água'],['esgoto','Esgoto'],['tomada','Tomada'],['interruptor','Interruptor'],['gas','Gás'],['registro_gas','Registro de gás'],['ar_condicionado','Ar-condicionado'],['luz','Luz'],['outro','Outro']];
var MED_ABRE=[['','Não informado'],['esquerda','Esquerda'],['direita','Direita'],['correr','De correr'],['outro','Outro']];
// "Mais medidas" do vão: estes campos (o tipo só abre com rascunho)
var MED_MAIS_VAO=['tipo','abre','guarnicao'];
function medRotulo(lista,v){var x=lista.filter(function(o){return o[0]===v})[0];return x?x[1]:''}
// nome do campo nas mensagens: o título do cartão sem a parede, ", " e o nome curto (contrato M4a, ponto 12)
function medEx(t,base,curto,extra){return Object.assign({t:t,nome:curto?base+', '+curto:base},extra||{})}
// texto que a pessoa escolheu, como aparece na tela: a opção do select (vazio fica vazio, para a frase de limpeza), ou o próprio valor
function medTextoCampo(el){
  if(!el)return '';
  if(el.tagName==='SELECT'){if(el.value==='')return '';var o=el.options[el.selectedIndex];return o?o.text:String(el.value)}
  return el.value==null?'':String(el.value);
}
// texto do rascunho para as mensagens: o mostra (escolha) ou o próprio texto
function medMostraRasc(r){var x=r.mostra!==undefined?r.mostra:r.texto;return String(x==null?'':x).trim()}
var medToque=false;
function medComodosDo(pid){return (S.medicoes||[]).filter(function(c){return c&&typeof c==='object'&&c.projetoId===pid})}
function medComodosVivos(pid){return medComodosDo(pid).filter(function(c){return !c.excluido})}
function medComodo(id){return (S.medicoes||[]).find(function(c){return c&&c.id===id})||null}
function medItens(c){var r=[];if(!c)return r;Object.keys(c).forEach(function(k){var v=c[k];if(k.indexOf('i_')===0&&v&&typeof v==='object'&&!Array.isArray(v)&&!v.apagado&&typeof v.t==='string')r.push(v)});return r}
function medNumero(v){return v!==null&&v!==undefined&&v!==''&&!isNaN(Number(v))}
// resumo da lista de cômodos (contrato M4a, ponto 11). Vão e obstáculo contam com algum campo com valor (o tipo sozinho não
// conta no vão); o ponto conta com o tipo; a diagonal não aparece; no croqui as paredes não contam (a medida está no desenho).
function medTemValor(x,campos){return campos.some(function(f){return !medValorVazio(x[f])})}
function medResumo(c){
  var np=0,na=0,nv=0,npo=0,nob=0,nn=0,nf=0,croqui=!!c&&c.paredes==='croqui';
  medItens(c).forEach(function(x){
    if(x.t==='parede'){if(!croqui&&(medNumero(x.comp)||medNumero(x.compBaixo)||medNumero(x.compAlto)))np++}
    else if(x.t==='altura'){if(medNumero(x.comp))na++}
    else if(x.t==='vao'){if(medTemValor(x,MED_CAMPOS_ITEM.vao))nv++}
    else if(x.t==='ponto'){if(!medValorVazio(x.tipo))npo++}
    else if(x.t==='obstaculo'){if(medTemValor(x,MED_CAMPOS_ITEM.obstaculo))nob++}
    else if(x.t==='nota'){if(String(x.texto||'').trim())nn++}
    else if(x.t==='foto')nf++;
  });
  var p=[];
  if(np)p.push(np+(np===1?' parede':' paredes'));
  if(na)p.push(na+(na===1?' altura':' alturas'));
  if(nv)p.push(nv===1?'1 porta ou janela':nv+' portas e janelas');
  if(npo)p.push(npo===1?'1 ponto':npo+' pontos');
  if(nob)p.push(nob===1?'1 obstáculo':nob+' obstáculos');
  if(nn)p.push(nn+(nn===1?' anotação':' anotações'));
  if(nf)p.push(nf+(nf===1?' foto':' fotos'));
  return p.length?p.join(', '):'Sem medidas ainda';
}
function medSelo(c){
  if(window.KlNet&&KlNet.pendente&&KlNet.pendente('medicoes',c.id))return {cls:'warn',txt:'Não conferida'};
  if(c.estado==='conferida'){
    var rs=c.conferencia&&Array.isArray(c.conferencia.ressalvas)?c.conferencia.ressalvas:[];
    return rs.length?{cls:'warn',txt:'Conferida com ressalva'}:{cls:'ok',txt:'Conferida'};
  }
  return {cls:'warn',txt:'Não conferida'};
}
function medRascs(){var m=S.med,o=[];if(m&&m.rasc)Object.keys(m.rasc).forEach(function(k){o.push(m.rasc[k])});return o}
// quantas alterações desta medição o servidor recusou desde que a ficha abriu (na lista: de qualquer cômodo do projeto)
function medRecusas(){
  var m=S.med;if(!m||!m.abertaEm||!window.KlNet||typeof KlNet.recusadasDesde!=='function')return 0;
  // cômodos desta visita (os da cópia e o aberto): um cômodo recusado inteiro sai da cópia e não pode deixar de contar (correções 3, C1)
  m.vistos=m.vistos||{};
  medComodosDo(m.projetoId).forEach(function(x){m.vistos[x.id]=1});
  if(m.comodoId)m.vistos[m.comodoId]=1;
  var ids=m.comodoId?[m.comodoId]:Object.keys(m.vistos);
  return ids.reduce(function(s,id){return s+(Number(KlNet.recusadasDesde('medicoes',id,m.abertaEm))||0)},0);
}
// situação da conexão e da fila (contrato M3a, ponto 8)
function medSituacao(){
  var n=window.KlNet&&KlNet.naFila?KlNet.naFila():0,on=!!(window.KlNet&&KlNet.online&&KlNet.online());
  if(on&&!n)return 'Tudo salvo no servidor.';
  if(on)return 'Enviando '+n+(n===1?' item':' itens')+'…';
  if(n)return n+(n===1?' item guardado':' itens guardados')+' neste aparelho, esperando a internet. Não saia da conta e não limpe o navegador.';
  return 'Sem internet. O que você medir fica guardado neste aparelho.';
}
function medFaixa(){
  if(medSemCopia())return 'Entre de novo para continuar. O que digitar agora não será gravado.';
  var rs=medRascs();
  if(rs.length)return 'Falta salvar: '+rs.map(function(r){return r.nome}).join(', ')+'. Corrija ou apague o valor.';
  if(S.medFotosPreparo>0)return 'Guardando fotos… Não feche a tela.';
  var t=medSituacao(),nr=medRecusas();
  // com recusa, a situação só entra quando há item na fila ou falta internet: nunca "Tudo salvo" depois de "não aceitou" (ponto 8)
  var na=window.KlNet&&KlNet.naFila?KlNet.naFila():0,on=!!(window.KlNet&&KlNet.online&&KlNet.online());
  return nr?'O servidor não aceitou '+nr+(nr===1?' alteração':' alterações')+' desta medição. Toque no aviso da conexão para ver.'+((na||!on)?' '+t:''):t;
}
function medFaixaSelo(){
  var f=$('#med-faixa'),tf=medFaixa();if(f&&f.textContent!==tf)f.textContent=tf;
  var c=S.med&&S.med.comodoId?medComodo(S.med.comodoId):null,s=$('#med-selo');
  if(c&&s){var sl=medSelo(c);s.className='badge '+sl.cls;s.textContent=sl.txt}
}
function medOcupado(){
  var a=document.activeElement,fm=$('#ficha-med');
  return medToque||!!(a&&fm&&fm.contains(a)&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
}
// letras de parede na tela. Quatro paredes: A a D e as que têm medida. Outra forma: só as que têm medida. Em qualquer
// caso, a letra acrescentada nesta visita (m.extra) fica na tela até sair do cômodo, mesmo depois de apagada.
function medChaveParede(l){return 'i_parede_'+l.toLowerCase()}
function medLetras(c){
  var ex=(S.med&&S.med.extra)||[],out=[];
  MED_LETRAS.split('').forEach(function(l,i){
    var it=c[medChaveParede(l)],vivo=!!it&&typeof it==='object'&&!it.apagado,rk=medChaveParede(l)+'.';
    var comRasc=!!S.med&&Object.keys(S.med.rasc||{}).some(function(x){return x.indexOf(rk)===0});
    if((c.forma==='outra'?vivo:(i<4||vivo))||ex.indexOf(l)>=0||comRasc)out.push(l);
  });
  return out;
}
// o que muda a estrutura da ficha nas listas de itens: a lista, o tipo, a parede, o peitoril visível e o "mais" (contrato M4a, ponto 10)
function medAssinaturaItens(c){
  return ['obstaculo','vao','ponto'].map(function(t){return t+':'+medLinhas(t).map(function(id){
    var o=c[id]&&typeof c[id]==='object'?c[id]:null,tp=medTipoDe(id)||'',par=medValorDe(o,'parede');
    var pe=t==='vao'&&(tp!=='porta'||!medValorVazio(medValorDe(o,'peitoril'))||!!S.med.rasc[id+'.peitoril'])?1:0,mais=t==='vao'&&medMaisAberto(id)?1:0;
    return id+'~'+tp+'~'+(par==null?'':par)+'~'+pe+'~'+mais}).join(',')}).join('|');
}
function medAssinatura(){
  var m=S.med;if(!m)return '';
  var c=m.comodoId?medComodo(m.comodoId):null;
  var mais=c?medLetras(c).map(function(l){return medMaisAberto(medChaveParede(l))?1:0}).join(''):'';
  if(c)return 'C|'+c.id+'|'+(c.nome||'')+'|'+medSelo(c).txt+'|'+(S.canWrite?1:0)+'|'+(c.forma||'')+'|'+(c.paredes||'')+'~'+(medParedesMostra(c)?1:0)+(medDiagonaisMostra(c)?1:0)+'|'+JSON.stringify(c.acabamento||{})+'|'+medLetras(c).join('')+'|'+mais+'|'+medLinhas('altura').join(',')+'|'+medLinhas('nota').join(',')+'|'+medLinhas('foto').join(',')+'|'+(medIdsDo(c,'foto').length>=MED_LIMITE_FOTOS?'F':'')+(medItensVivos(c)>=MED_LIMITE_ITENS?'I':'')+'|'+medAssinaturaItens(c)+'|E'+medFotoErrosDo(c.id).length;
  return 'L|'+(projById(m.projetoId)?1:0)+'|'+(S.canWrite?1:0)+'|'+(S.lida.medicoes?1:0)+'|'+medComodosVivos(m.projetoId).map(function(x){return x.id+'~'+(x.nome||'')+'~'+(Number(x.ordem)||0)+'~'+medSelo(x).txt+'~'+medResumo(x)}).join('|')+'|X'+(medApagarVisivel()?1:0)+'|'+medComodosExcluidos(m.projetoId).map(function(x){return x.id+'~'+(x.nome||'')+'~'+(x.excluidoPor||'')+'~'+(x.excluidoEm||'')+'~'+(x.chegouDepois===true?1:0)+'~'+medApagarMotivo(x)}).join('|');
}
function medHTML(){
  var m=S.med;if(!m)return '';
  var p=projById(m.projetoId),pode=S.canWrite,c=m.comodoId?medComodo(m.comodoId):null,cabeca,corpo;
  if(c){
    var a=c.acabamento||{},sl=medSelo(c);
    cabeca='<div class="med-topo"><button class="btn sm" data-action="med-voltar">‹ Cômodos</button><button class="btn sm" data-action="med-fechar">Fechar</button></div>'+
      '<div class="med-titulo"><h2>'+esc(c.nome||'Cômodo')+'</h2><span id="med-selo" class="badge '+sl.cls+'">'+esc(sl.txt)+'</span>'+
      (pode?'<button class="btn sm" data-action="med-editar">Editar cômodo</button>':'')+'</div>';
    corpo='<div id="med-faixa" class="med-faixa" role="status">'+esc(medFaixa())+'</div>'+
      '<div class="med-contas-linha"><button class="btn sm" type="button" id="med-contas-btn" data-action="med-contas" style="visibility:hidden"><span id="med-contas-txt"></span></button><span id="med-contas-viva" class="med-so-leitor" role="status"></span></div>'+
      '<p class="med-acab">Paredes: '+(a.paredes==='acabadas'?'acabadas':'falta revestir')+' · Piso: '+(a.piso==='acabado'?'acabado':'falta o piso')+'</p>'+
      '<section class="med-sec" id="med-sec-fotos"><h3>Fotos</h3>'+medFotosBloco(c)+'</section>'+
      '<section class="med-sec" id="med-sec-paredes"><h3>Paredes</h3><div id="med-paredes">'+medParedesHTML(c)+'</div></section>'+
      (medDiagonaisMostra(c)?'<section class="med-sec" id="med-sec-diagonais"><h3>Diagonais</h3><div id="med-diagonais">'+medDiagonaisHTML()+'</div></section>':'')+
      '<section class="med-sec" id="med-sec-alturas"><h3>Altura do piso ao teto</h3><div id="med-alturas">'+medAlturasHTML(c)+'</div></section>'+
      '<section class="med-sec" id="med-sec-frente"><h3>Paredes de frente</h3><div id="med-frente">'+medFrenteHTML(c)+'</div></section>'+
      '<section class="med-sec" id="med-sec-vaos"><h3>Portas e janelas</h3><div id="med-vaos">'+medVaosHTML(c)+'</div></section>'+
      '<section class="med-sec" id="med-sec-pontos"><h3>Pontos</h3><div id="med-pontos">'+(medLinhasTela(c,'ponto').length?'<p class="med-sub small muted">Esquerda e direita são de quem olha a parede de dentro do cômodo.</p>':'')+medPontosHTML(c)+'</div></section>'+
      '<section class="med-sec" id="med-sec-obstaculos"><h3>Vigas, pilares e outros</h3><div id="med-obstaculos">'+(medLinhasTela(c,'obstaculo').length?'<p class="med-sub small muted">Esquerda e direita são de quem olha a parede de dentro do cômodo.</p>':'')+medObstaculosHTML(c)+'</div></section>'+
      '<section class="med-sec" id="med-sec-contas"><h3 tabindex="-1">Conferência das medidas</h3><div id="med-contas"></div></section>'+
      '<section class="med-sec" id="med-sec-conferir"><h3>Medição conferida</h3><div id="med-conferir">'+medConferirHTML(c)+'</div></section>'+
      '<section class="med-sec" id="med-sec-notas"><h3>Anotações</h3><div id="med-notas">'+medNotasHTML(c)+'</div>'+
      (medItensVivos(c)>=MED_LIMITE_ITENS?'<p class="hint">Este cômodo chegou a 200 itens. Crie outro cômodo para continuar.</p>':'')+'</section>';
  }else{
    var vivos=medOrdena(medComodosVivos(m.projetoId));
    cabeca='<div class="med-topo"><h2>Medição</h2><button class="btn sm" data-action="med-fechar">Fechar</button></div>';
    corpo='<p class="med-sub small muted">'+esc(p?p.nome:'Projeto')+(p?' · '+esc(nomeCliente(p.clienteId)):'')+'</p>'+
      '<div id="med-faixa" class="med-faixa" role="status">'+esc(medFaixa())+'</div>'+
      (pode&&vivos.length<MED_LIMITE_COMODOS?'<div class="card-actions"><button class="btn primary" data-action="med-novo">+ Cômodo</button></div>':'')+
      (vivos.length>=MED_LIMITE_COMODOS?'<p class="hint">Este projeto já tem 20 cômodos.</p>':'')+
      (vivos.length?'<div class="med-lista">'+vivos.map(function(x){var sl=medSelo(x);return '<button class="med-comodo" data-action="med-abrir" data-id="'+esc(x.id)+'"><span class="med-nome">'+esc(x.nome||'Cômodo')+'</span><span class="badge '+sl.cls+'">'+esc(sl.txt)+'</span><span class="small muted">'+esc(medResumo(x))+'</span></button>'}).join('')+'</div>':
        '<p class="med-vazio">'+(S.lida.medicoes?'Nenhum cômodo medido ainda.':'Ainda não recebi as medições do servidor. As que você fizer agora ficam guardadas neste aparelho.')+'</p>')+(vivos.length?'<div class="card-actions"><button class="btn" type="button" data-action="med-vista">Ver ficha completa</button></div>':'')+medExcluidosHTML(m.projetoId);
  }
  return '<div class="overlay med-ov"><div class="panel" role="dialog" aria-modal="true" aria-label="Medição">'+cabeca+corpo+'</div></div>';
}
// há rascunho (texto não salvo) em medidas que começam por este prefixo: a seção fica na tela até a pessoa resolver
function medRascPrefixo(p){var r=(S.med&&S.med.rasc)||{};return Object.keys(r).some(function(x){return x.indexOf(p)===0})}
// croqui: as medidas das paredes estão no desenho do Axiordos, então os cartões saem da ficha; com rascunho de parede, ficam (contrato M4b, ponto 19)
function medParedesMostra(c){return c.paredes!=='croqui'||medRascPrefixo('i_parede_')}
// esquema das paredes, ao lado do texto (contrato M4b, ponto 18): A em cima, B à direita, C embaixo, D à esquerda; cantos 1 a 4; diagonais tracejadas. Cores pelo tema
function medEsquemaHTML(){
  return '<svg class="med-esq-svg" viewBox="0 0 120 120" width="120" height="120" role="img" aria-label="Esquema do cômodo: parede A em cima, B à direita, C embaixo e D à esquerda. Cantos 1 a 4 no sentido horário. Diagonais 1-3 e 2-4 tracejadas.">'+
    '<rect class="med-esq-rect" x="28" y="28" width="64" height="64"/>'+
    '<line class="med-esq-diag" x1="28" y1="28" x2="92" y2="92"/><line class="med-esq-diag" x1="92" y1="28" x2="28" y2="92"/>'+
    '<text x="60" y="16">A</text><text x="106" y="60">B</text><text x="60" y="106">C</text><text x="14" y="60">D</text>'+
    '<text x="20" y="20">1</text><text x="100" y="20">2</text><text x="100" y="100">3</text><text x="20" y="100">4</text></svg>';
}
function medParedesHTML(c){
  var pode=S.canWrite,letras=medLetras(c),croqui=c.paredes==='croqui',h='';
  // croqui: o esquema continua (as letras servem a pontos e vãos); só os campos de parede saem (contrato M4b, pontos 18 e 19)
  if(croqui){h+='<div class="med-esq"><p class="med-sub small muted">As medidas das paredes deste cômodo estão no desenho do Axiordos.</p>'+(c.forma==='quatro'?medEsquemaHTML():'')+'</div>';if(!medParedesMostra(c))return h}
  else{
    h+='<div class="med-esq"><p class="med-sub small muted">Meça entre os cantos, a cerca de 1 m do piso. A parede A é a da porta de entrada; siga no sentido horário.</p>'+(c.forma==='quatro'?medEsquemaHTML():'')+'</div>';
    if(c.forma==='outra')h+='<p class="med-sub small muted">Desenhe o contorno num papel, fotografe e dê uma letra a cada parede, no sentido horário.</p>';
  }
  h+=letras.map(function(l){return medParedeHTML(c,l)}).join('');
  if(c.forma==='outra'&&letras.length<MED_LETRAS.length&&pode&&medItensVivos(c)<MED_LIMITE_ITENS)h+='<div class="card-actions"><button class="btn" type="button" data-action="med-parede-mais">+ Parede</button></div>';
  if(c.forma==='outra'&&!letras.length)h+='<p class="med-vazio">Nenhuma parede ainda. Toque em + Parede.</p>';
  return h;
}
// campos de "mais medidas": os da parede, ou os do vão (contrato M4a, ponto 10). O vão ainda não nascido vem da escolha do botão
function medCamposMais(k){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,it=c&&c[k];
  if((it&&typeof it==='object'&&it.t==='vao')||(!it&&m&&m.tipos&&m.tipos[k]!==undefined&&m.tipos[k]!==null&&MED_TIPOS_VAO.some(function(o){return o[0]===m.tipos[k]})))return MED_MAIS_VAO;
  return ['compBaixo','compAlto','obs'];
}
// "tipo" nunca abre sozinho, só com rascunho (contrato M4a, ponto 10)
function medMaisAberto(k,campos){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,it=c&&c[k]&&typeof c[k]==='object'?c[k]:{};
  campos=campos||medCamposMais(k);
  // texto não salvo em "mais medidas" mantém a linha aberta, mesmo que a pessoa tenha fechado
  if(m&&m.rasc&&campos.some(function(f){return !!m.rasc[k+'.'+f]}))return true;
  if(m.mais[k]!==undefined)return !!m.mais[k];
  return campos.some(function(f){return f!=='tipo'&&!medValorVazio(medValorDe(it,f))});
}
function medParedeHTML(c,l){
  var k=medChaveParede(l),nome='Parede '+l,aberto=medMaisAberto(k),ex={t:'parede',rot:l,nome:nome},pode=S.canWrite&&c.forma==='outra'&&(S.med.novas||[]).indexOf(l)>=0;
  if(aberto&&S.med.mais[k]===undefined)S.med.mais[k]=true; // medida do colega abre a linha e ela fica aberta
  return '<div class="med-parede"><div class="med-cab"><h4>'+esc(nome)+'</h4><button class="btn sm" type="button" data-action="med-mais" data-chave="'+esc(k)+'" aria-expanded="'+(aberto?'true':'false')+'">'+(aberto?'Menos medidas':'Mais medidas')+'</button></div>'+
    medCampo(k,'comp','medida','Entre os cantos (mm)',Object.assign({aviso:true},ex))+
    (pode?'<div class="med-acoes"><button class="btn sm" type="button" data-action="med-remover" data-item="'+esc(k)+'" data-t="parede" data-rot="'+esc(l)+'">Remover</button></div>':'')+
    (aberto?medCampo(k,'compBaixo','medida','Junto ao piso (mm)',medEx('parede',nome,'junto ao piso',{rot:l}))+medCampo(k,'compAlto','medida','Junto ao teto (mm)',medEx('parede',nome,'junto ao teto',{rot:l}))+medCampo(k,'obs','texto','Observação',medEx('parede',nome,'observação',{rot:l,max:200})):'')+
    '</div>';
}
// campo de medida ou de texto: a função que gera todos. Mostra o valor (ou o rascunho), a leitura em mm e em m, o aviso
// de parede fora do comum e a mensagem. ex: {t (tipo do item), rot (letra), nome (para a faixa), aviso, max}.
// Quem grava é medGravaCampo.
function medCampo(item,campo,tipo,rotulo,ex){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,it=c&&c[item]&&typeof c[item]==='object'?c[item]:{};
  var k=item+'.'+campo,r=m.rasc[k],id='med-'+item+'-'+campo,medida=tipo==='medida',escolha=tipo==='escolha',zero=medida&&medZeroOk(ex.t,campo);
  var rev=r?r.rev:medRevDe(it),val=r?r.texto:medTextoDe(campo==='tipo'?medTipoDe(item):medValorDe(it,campo));
  var av=medida&&ex.aviso&&!r?medAvisoTexto(k,medValorDe(it,campo)):'';
  var attrs=' data-item="'+esc(item)+'" data-campo="'+esc(campo)+'" data-tipo="'+tipo+'" data-t="'+esc(ex.t)+'" data-rev="'+rev+'" data-nome="'+esc(ex.nome||rotulo)+'"'+
    (ex.rot?' data-rot="'+esc(ex.rot)+'"':'')+(ex.aviso?' data-aviso="1"':'')+(zero?' data-zero="1"':'')+
    (ex.de!==undefined?' data-de="'+ex.de+'" data-ate="'+ex.ate+'"':'')+(escolha?' data-valor="'+esc(val)+'"'+(r&&r.mostra!==undefined?' data-mostra="'+esc(r.mostra)+'"':''):'');
  var ro=S.canWrite?'':' readonly',maxa=ex.max?' maxlength="'+ex.max+'"':'';
  // escolha: o select recebe o valor depois de desenhado (medSelPoe, em medEstrutura), que acrescenta a opção se ela não está na lista
  var campoHTML=escolha?'<select id="'+esc(id)+'"'+attrs+(S.canWrite?'':' disabled')+'>'+(ex.opcoes||[]).map(function(o){return '<option value="'+esc(o[0])+'">'+esc(o[1])+'</option>'}).join('')+'</select>':
    ex.area?'<textarea id="'+esc(id)+'" rows="3"'+maxa+attrs+ro+'>'+esc(val)+'</textarea>':
    '<input id="'+esc(id)+'" type="text"'+(medida?' inputmode="numeric"':'')+' autocomplete="off"'+maxa+' value="'+esc(val)+'"'+attrs+ro+'>';
  return '<div class="fld med-campo"><div class="med-rotulo"><label for="'+esc(id)+'">'+esc(rotulo)+'</label>'+
    (medida?'<span class="med-leitura">'+esc(medLeitura(val,zero))+'</span>':'')+'</div>'+campoHTML+
    '<div class="med-erro">'+esc(r?r.msg:'')+'</div>'+
    (av?medAvisoHTML(k,av,medValorDe(it,campo)):'')+'</div>';
}
function medAvisoTexto(k,v){
  if(typeof v!=='number'||(v>=1000&&v<=20000)||!S.med||S.med.certo[k]===v)return '';
  if(v<1000){var cm=Math.round(v/10),tcm=cm>=100?String(v/10).replace('.',','):String(cm);return v+' mm são '+tcm+' cm. É isso mesmo?'}
  return v+' mm são '+String(v/1000).replace('.',',')+' m. É isso mesmo?';
}
function medAvisoHTML(k,txt,v){return '<div class="med-aviso" role="note"><span>'+esc(txt)+'</span> <button class="btn sm" type="button" data-action="med-certo" data-chave="'+esc(k)+'" data-v="'+esc(String(v))+'">Está certo</button></div>'}
function medRevDe(it){return it&&Number.isInteger(it.rev)&&it.rev>=0?it.rev:0}
function medTextoDe(v){return v===null||v===undefined?'':String(v)}
// item apagado (Remover) não mostra o valor velho: campo vazio, mesmo que o servidor ainda guarde o número
function medValorDe(it,campo){return it&&!it.apagado?it[campo]:null}
function medValorVazio(v){return v===null||v===undefined||v===''}
// lê o texto de uma medida: {vazio}, {v} (milímetros inteiros) ou {erro}
function medLe(txt,zero){
  var s=txt===null||txt===undefined?'':String(txt);
  if(!s.trim())return {vazio:true};
  var p=/^\s*(\d+|\d{1,3}(\.\d{3})+)\s*$/.exec(s);
  if(!p)return {erro:'Digite em milímetros, sem vírgula. Exemplo: 3,52 m é 3520.'};
  var v=Number(p[1].replace(/\./g,''));
  var min=zero?0:1;
  if(!(v>=min&&v<=100000))return {erro:'A medida vai de '+min+' a 100000 mm.'};
  return {v:v};
}
// chave para comparar o que a pessoa digitou com o que estava antes: número com número, texto sem espaços nas pontas
function medChave(txt,zero){var p=medLe(txt,zero);return p.v!==undefined?'n'+p.v:p.vazio?'vazio':'t'+String(txt).trim()}
function medLeitura(txt,zero){
  var p=medLe(txt,zero);if(p.v===undefined)return '';if(p.v===0)return '0 mm = 0 m';
  var s=p.v%10===0?(p.v/1000).toFixed(2):(p.v/1000).toFixed(3);
  return p.v+' mm = '+s.replace('.',',')+' m';
}
function medSetTxt(cartao,sel,txt){var x=cartao.querySelector(sel);if(x)x.textContent=txt}
// atualiza um campo com o que a tela tem (valor, data-rev, leitura, aviso). Campo com foco só ganha a leitura, salvo forca.
// Campo com rascunho só mostra a mensagem: o texto dele é da pessoa.
function medCampoAtualiza(el,forca){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null;
  if(!c||!el||!el.dataset||!el.dataset.item)return;
  var item=el.dataset.item,campo=el.dataset.campo,k=item+'.'+campo,r=m.rasc[k],cartao=el.closest('.med-campo'),it=c[item]&&typeof c[item]==='object'?c[item]:null,zero=medZeroOk(el.dataset.t,campo);
  var parado=!!forca||el!==document.activeElement;
  if(campo==='desc')medSugDesc(item);
  if(r){if(cartao){medSetTxt(cartao,'.med-erro',r.msg);if(el.dataset.tipo==='medida')medSetTxt(cartao,'.med-leitura',medLeitura(el.value,zero))}return}
  if(parado){
    // o tipo que ainda não nasceu vem da escolha guardada (medTipoDe); o select recebe o valor com medSelPoe
    var v=medTextoDe(campo==='tipo'?medTipoDe(item):medValorDe(it,campo));
    if(el.tagName==='SELECT')medSelPoe(el,v);else el.value=v;
    el.dataset.rev=String(medRevDe(it));
  }
  if(!cartao)return;
  medSetTxt(cartao,'.med-erro','');
  if(el.dataset.tipo==='medida')medSetTxt(cartao,'.med-leitura',medLeitura(el.value,zero));
  if(parado){
    // só recria o aviso se mudou: o redesenho a cada 2 s não pode trocar o botão "Está certo" debaixo do toque (ponto 2)
    var va=medValorDe(it,campo),old=cartao.querySelector('.med-aviso'),bt=old&&old.querySelector('[data-v]'),av=el.dataset.aviso==='1'&&it?medAvisoTexto(k,va):'';
    if(!(old&&av&&bt&&bt.dataset.v===String(va))){if(old)old.parentNode.removeChild(old);if(av)cartao.insertAdjacentHTML('beforeend',medAvisoHTML(k,av,va))}
  }
}
function medAtualizaCampos(){
  if(!S.med)return;
  medFotosAtualiza();
  document.querySelectorAll('#ficha-med input[data-item],#ficha-med textarea[data-item],#ficha-med select[data-item]').forEach(function(el){if(el!==document.activeElement){medCampoAtualiza(el);medFotoSelMostra(el)}});
  medContasSe();
}
// redesenha a ficha: com forca (ação da própria pessoa) na hora; sem forca, só se medRele marcou que a estrutura mudou
// e nenhum campo tem foco nem há toque em curso
function medEstrutura(forca){
  var el=$('#ficha-med');if(!el)return;
  if(!S.med){if(el.innerHTML)el.innerHTML='';return}
  if(!forca&&(!S.med.sujo||medOcupado()))return;
  if(!forca&&medSemCopia())return;
  var mcl=S.med.comodoId?medComodo(S.med.comodoId):null;if(mcl)medCanoLimpaSem(mcl);
  var pa=el.querySelector('.panel'),rolou=pa?pa.scrollTop:0,fx0=el.querySelector('.med-fotos'),rolouX=fx0?fx0.scrollLeft:0;
  var exAberto=!!el.querySelector('details.med-excluidos[open]'),hAberto=!!el.querySelector('details.med-hist[open]');
  medCanoTrocando=true;try{el.innerHTML=medHTML()}finally{medCanoTrocando=false}
  if(exAberto){var dEx=el.querySelector('details.med-excluidos');if(dEx)dEx.open=true} // a lista de excluídos continua aberta depois do redesenho (contrato M5, E7, F2)
  if(hAberto){var dH=el.querySelector('details.med-hist');if(dH)dH.open=true} // o histórico da conferência também (correção A6)
  el.querySelectorAll('select[data-item]').forEach(function(s){medSelPoe(s,s.getAttribute('data-valor')||'',s.getAttribute('data-mostra'))}); // escolha: o valor entra depois de desenhado
  var pn=el.querySelector('.panel');if(pn)pn.scrollTop=rolou; // o redesenho comum mantém a rolagem
  var fx1=el.querySelector('.med-fotos');if(fx1){fx1.scrollLeft=S.med.irFoto?fx1.scrollWidth:rolouX;S.med.irFoto=false} // a faixa de fotos mantém a rolagem; foto guardada leva à nova
  var fila=el.querySelector('.med-abas'),abAt=el.querySelector('.med-abas .med-aba[aria-pressed="true"]');if(fila&&abAt)fila.scrollLeft=Math.max(0,abAt.offsetLeft-fila.offsetLeft-fila.clientLeft); // a aba ativa fica à vista na fila (sem mexer na rolagem do painel)
  S.med.sig=medAssinatura();S.med.sujo=false;
  medContasAtualiza();
}
// chegou dado novo: atualiza só os campos parados, a faixa e o selo; estrutura diferente é refeita logo depois, sem mexer no campo em foco
// a janela de conferir ou desfazer acompanha a ficha que chega (contrato M5, E2b, ponto 8): fecha quando a ficha já está no outro estado ou o cômodo sumiu; refaz só o que mudou
function medConfRele(){
  var cf=S.medConf;if(!cf)return;
  if(cf.resposta){closeModal();return}
  var c=medComodo(cf.cid);
  if(cf.tipo==='apagar'){if(!cf.enviando)medApagarRele(cf,c);return}
  // sessão vencida ou lista não lida: a janela fica com o aviso e não fecha (correção, suspeita da sessão)
  if(!S.lida.medicoes){cf.msg='Sua sessão terminou. Entre de novo.';medConfMsgAtualiza();return}
  if(!c||c.excluido){closeModal();return}
  if(cf.enviando)return;
  if(cf.tipo==='desfazer'){
    if(c.estado!=='conferida'){toast('A ficha já está não conferida.');closeModal();return}
    if(c.v!==cf.v){cf.v=c.v;cf.msg='A ficha mudou enquanto a janela estava aberta. Confira de novo.';medConfMsgAtualiza()}
    return;
  }
  if(c.estado==='conferida'){
    var cf2=c.conferencia;
    toast(cf.tentou||!cf2?'Medição conferida.':'Conferida por '+(cf2.por||'—')+' em '+custoQuandoTxt(cf2.em)+'.');
    closeModal();return;
  }
  var sig=medSigConf(c);
  if(c.v===cf.v&&sig===cf.sig)return;
  var fal=!!medFaltas(c),era=cf.falta;
  medGuardaTextos();
  cf.sig=sig;cf.falta=fal;cf.exigidos=medExigidos(c);
  // o que a pessoa viu (cf.visto) contra a ficha de agora; sem nada que a conferência atesta, a versão avança calada (correção A1)
  if(c.v!==cf.v){
    if(cf.msg==='A ficha mudou. Confira de novo.')cf.msg='';
    cf.aguarda=false;cf.mudancas=medMudancas(cf.visto,c);cf.vNovo=c.v;
    if(!cf.mudancas.length){cf.v=c.v;cf.visto=JSON.parse(JSON.stringify(c));cf.vNovo=null}
  }
  if(fal&&era&&cf.falTxt===medFaltas(c))return;
  if(fal||era){cf.falTxt=medFaltas(c);var temMud=!!(cf.mudancas&&cf.mudancas.length);if(temMud){cf.viLiberaEm=Date.now()+600;cf.mudHTML=medMudouHTML(cf)}openModal(medConfModalHTML());if(temMud)medConfViArma();return}
  medConfListaAtualiza();
}
function medRele(){
  medVistaRele();
  medLinhaAxRele();
  var m=S.med;if(!m)return;
  medConfRele();
  if(S.lida.projetos&&!projById(m.projetoId)){medFecha();toast('Este projeto foi excluído.');return}
  if(m.comodoId){
    var c=medComodo(m.comodoId);
    if(c&&c.excluido){medGravaAberto();var perdi=medCitaPerdido();m.comodoId=null;medRascZera();medNovaVisita();medEstrutura(true);medTopo();toast('Este cômodo foi excluído por outra pessoa.'+perdi,!!perdi)}
    else if(!c&&S.lida.medicoes&&!(window.KlNet&&KlNet.pendente&&KlNet.pendente('medicoes',m.comodoId))){var perdi2=medCitaPerdido();m.comodoId=null;medRascZera();medNovaVisita();medEstrutura(true);medTopo();toast('Este cômodo foi apagado.'+perdi2,!!perdi2)}
  }
  if(medSemCopia()){
    // o rascunho que não saiu fica guardado para o login (correções 4, A5)
    if(m.rasc)Object.keys(m.rasc).forEach(function(k){var r=m.rasc[k];medGuardaPerdido(medFraseNaoGravado(r.nome||'Medida',medMostraRasc(r)))});
    medFaixaSelo();return}
  medAtualizaCampos();
  medFaixaSelo();
  if(medAssinatura()!==m.sig){m.sujo=true;setTimeout(function(){medEstrutura(false)},0)}
}
function medRascZera(){if(S.med)S.med.rasc={}}
// texto que não saiu por sessão vencida: fica na aba (sessionStorage) até as medições chegarem de novo (contrato M3a, ponto 3; correções 2, ponto 1)
function medGuardaPerdido(texto){
  try{var antes=sessionStorage.getItem('kl_med_perdido')||'';if((' '+antes+' ').indexOf(' '+texto+' ')>=0)return;sessionStorage.setItem('kl_med_perdido',antes?antes+' '+texto:texto)}catch(e){}
}
// lê e apaga o que ficou guardado; mostra uma vez, depois que a sessão voltou
function medAvisaPerdido(){
  var t=null;try{t=sessionStorage.getItem('kl_med_perdido');sessionStorage.removeItem('kl_med_perdido')}catch(e){}
  var txt=t?t+' A sessão tinha vencido. Abra a Medição e digite outra vez.':'',marca=medMarcaIni;
  medMarcaIni=0; // uma vez só
  if(marca){
    // só apaga a marca se ainda for a que o aparelho tinha ao abrir; uma marca nova, de outra foto, fica
    try{if(localStorage.getItem(MED_MARCA_FOTO)===String(marca))localStorage.removeItem(MED_MARCA_FOTO)}catch(e){}
    if(Date.now()-marca<30*60*1000)txt+=(txt?' ':'')+'A tela recarregou enquanto a câmera ou a galeria estava aberta. A última foto pode não ter sido guardada. Abra a Medição e confira.';
  }
  if(txt)toastJunta(txt,true);
}
// estado que vale só para uma visita ao cômodo (paredes acrescentadas, "mais medidas", avisos aceitos, rascunho)
function medNovaVisita(){var m=S.med;if(!m)return;m.extra=[];m.mais={};m.certo={};m.rasc={};m.sairAte=0;m.descarta=false;m.alt=null;m.nota=null;m.fotos=null;m.vao=null;m.ponto=null;m.obstaculo=null;m.tipos={};m.novas=[];m.irFoto=false;m.frente=null;m.canoCurva=null;m.canoEspera={}}
function medAbre(pid){
  permsCarregar(); // o apagar de vez precisa de S.admin: carrega as permissões uma vez (contrato M5, E7, F1)
  if(S.med)medFecha();
  S.med={projetoId:pid,comodoId:null,abertaEm:new Date().toISOString(),sig:'',sujo:false,relogio:setInterval(medRele,2000),rasc:{},extra:[],mais:{},certo:{},sairAte:0,descarta:false,novas:[],vistos:{},tipos:{},canoEspera:{},frente:{letra:'A',item:'',esc:null,marca:null}};
  medEstrutura(true);
  lockScroll();
}
// volta ao topo da ficha (cômodo novo, voltar à lista); o redesenho comum mantém a rolagem
function medTopo(){var p=$('#ficha-med .panel');if(p)p.scrollTop=0}
// sessão vencida: a cópia perdeu o cômodo aberto e a lista não chegou; nada do que for digitado sai (contrato M3a, ponto 3)
function medSemCopia(){var m=S.med;return !!m&&!!m.comodoId&&!((medComodo(m.comodoId)||{}).projetoId)&&!S.lida.medicoes}
// texto digitado e ainda não gravado no campo em foco; o aviso de cômodo que sumiu o cita
function medCitaPerdido(){
  var m=S.med,out=[],vistos={},a=document.activeElement;
  // rascunhos (texto que não saiu), inclusive os que não estão em foco (ponto 5)
  if(m&&m.rasc)Object.keys(m.rasc).forEach(function(k){vistos[k]=1;out.push(medFraseNaoGravado(m.rasc[k].nome||'Medida',medMostraRasc(m.rasc[k])))});
  if(a&&a.dataset&&a.dataset.canoItem&&a.closest&&a.closest('#ficha-med')&&!vistos[a.dataset.canoItem+'.cano-'+a.dataset.canoLado+'-'+a.dataset.canoI]){var ta=String(a.value==null?'':a.value).trim(),ia=a.dataset.ini===undefined?'':String(a.dataset.ini).trim();if(ta!==ia)out.push(medFraseNaoGravado(medCanoNomeTrecho(a.dataset.canoLado,Number(a.dataset.canoI)),ta))}
  if(a&&a.dataset&&a.dataset.item&&a.closest&&a.closest('#ficha-med')&&!vistos[a.dataset.item+'.'+a.dataset.campo]){
    var t=String(a.value==null?'':a.value).trim(),ini=a.dataset.ini===undefined?'':String(a.dataset.ini).trim();
    if(t!==ini)out.push(medFraseNaoGravado(a.dataset.nome||'Medida',medTextoCampo(a).trim()));
  }
  return out.map(function(s){return ' '+s}).join('');
}
// frase de uma medida que não saiu; campo esvaziado tem a sua própria frase
function medFraseNaoGravado(nome,t){return t===''?nome+': a limpeza do campo não foi gravada.':nome+': "'+t+'" não foi gravado.'}
function medFecha(){
  if(!S.med)return;
  var m=S.med;medGravaAberto();
  if(S.med!==m)return; // a gravação já fechou a ficha (ou abriu outra): não fecha de novo
  clearInterval(m.relogio);
  S.medFotoAberta=false;medMarcaSolta();
  S.med=null;
  medEstrutura(true);
  lockScroll();
  render();
}
function medAbreComodo(id){
  if(!S.med)return;
  medGravaAberto();
  S.med.comodoId=id;
  medNovaVisita();
  medEstrutura(true);
  var p=$('#ficha-med .panel');if(p)p.scrollTop=0;
}
// cômodos excluídos do projeto (contrato M5, E3): só a lista mostra, com restaurar
function medComodosExcluidos(pid){return medComodosDo(pid).filter(function(c){return c.excluido===true})}
function medExcluidosHTML(pid){
  var ex=medComodosExcluidos(pid);if(!ex.length)return '';
  var chegou=ex.some(function(x){return x.chegouDepois===true});
  return '<details class="med-excluidos"'+(chegou?' open':'')+'><summary>Cômodos excluídos ('+ex.length+')</summary>'+
    ex.map(function(x){
      var quem=x.excluidoPor?'Excluído por '+esc(x.excluidoPor)+(x.excluidoEm?' em '+esc(custoQuandoTxt(x.excluidoEm)):'')+'.':'Excluído neste aparelho.';
      return '<div class="med-excl-linha"><p><b>'+esc(x.nome||'Cômodo')+'</b></p><p class="small muted">'+quem+'</p>'+
        (x.chegouDepois===true?'<p class="small">Chegaram medidas depois de excluído. Confira antes de deixar de fora.</p>':'')+
        (S.canWrite?'<button class="btn sm" type="button" data-action="med-restaurar" data-id="'+esc(x.id)+'">Restaurar</button>':'')+(medApagarVisivel()?medApagarBotoes(x):'')+'</div>'
    }).join('')+'</details>';
}
// "Apagar de vez" (contrato M5, E7): o servidor decide quem pode; aqui só se mostra o botão e o motivo de estar desligado
function medApagarVisivel(){return !!S.canWrite&&(!naNuvem()||S.admin===true)}
function medApagarMotivo(c){
  if(!(window.KlNet&&KlNet.online&&KlNet.online()))return 'Para apagar é preciso internet.';
  if((window.KlNet&&KlNet.pendente&&KlNet.pendente('medicoes',c.id))||!Number.isInteger(c.v))return 'Espere as medidas subirem para apagar.';
  return '';
}
function medApagarBotoes(c){
  var motivo=medApagarMotivo(c);
  return '<button class="btn sm danger" type="button" data-action="med-apagar" data-id="'+esc(c.id)+'"'+(motivo?' disabled':'')+'>Apagar de vez</button>'+(motivo?'<p class="small muted">'+esc(motivo)+'</p>':'');
}
// fotos vivas do cômodo (a foto apagada não conta)
function medFotosVivas(c){return medIdsDo(c||{},'foto').length}
function medApagarAbre(el){
  var id=el.dataset.id,c=id?medComodo(id):null;
  if(!c||!c.excluido||!medApagarVisivel()){toast('Este cômodo não está mais na lista.');return}
  var motivo=medApagarMotivo(c);
  if(motivo){toast(motivo,true);return}
  S.medConf={cid:c.id,v:c.v,chave:KlNet.novaChave(),textos:{},msg:'',exigidos:[],tipo:'apagar',sig:'',falta:false,tentou:false,resposta:false,enviando:false,chegouDepois:c.chegouDepois===true};
  openModal(medConfModalHTML());
  var fc=document.querySelector('#med-conf-form [data-action="close-modal"]');if(fc&&fc.focus)fc.focus();
}
// a janela: Cancelar com o foco inicial; o botão de apagar leva o nome do cômodo; o texto de fotos some quando não há nenhuma
function medApagarHTML(cf){
  var c=medComodo(cf.cid)||{},nome=esc(c.nome||'Cômodo'),n=medFotosVivas(c),
    fotos=n>1?'As '+n+' fotos ficam 30 dias na lixeira. ':n===1?'A foto fica 30 dias na lixeira. ':'',
    txt='As medidas não podem ser recuperadas. '+fotos+'A cópia do backup externo não some. Medidas ainda guardadas em outro celular serão perdidas.',
    msg='<div id="med-conf-msg" class="med-erro" role="alert"'+(cf.msg?'':' style="display:none"')+'>'+esc(cf.msg||'')+'</div>';
  return '<form data-form="med-apagar" data-id="'+esc(cf.cid)+'" id="med-conf-form" novalidate><h2>Apagar de vez: '+nome+'</h2><p class="lead">'+esc(txt)+'</p>'+
    (c.chegouDepois===true?'<p class="small">Chegaram medidas depois de excluído.</p>':'')+msg+
    '<div class="actions"><button type="button" class="btn" data-action="close-modal">Cancelar</button><span class="sp"></span><button type="button" class="btn danger" data-action="med-apagar-ok" data-id="'+esc(cf.cid)+'"'+(cf.enviando?' disabled':'')+'>Apagar '+nome+'</button></div></form>';
}
// o pedido: a chave é a mesma até a resposta de sucesso ou de falha sem resposta; Enter não apaga (o botão é type="button")
async function medApagarOk(){
  var cf=S.medConf;if(!cf||cf.tipo!=='apagar'||cf.enviando)return;
  var f=document.getElementById('med-conf-form');
  if(!window.KlNet||typeof KlNet.api!=='function'){toast('Recurso indisponível nesta tela.',true);return}
  cf.msg='';cf.tentou=true;cf.enviando=true;
  var bt=f&&f.querySelector('[data-action="med-apagar-ok"]');if(bt)bt.disabled=true;
  var r=null;
  try{r=await KlNet.api('POST','/api/medicao/apagar',{chave:cf.chave,id:cf.cid,v:cf.v})}catch(e){r=null}finally{cf.enviando=false}
  return medRespostaApagar(cf,f,r);
}
// 200 com ok tira o cômodo da lista e fecha; 404 fecha; 409 de versão e os outros erros ficam abertos, com chave nova; rede e 200 sem ok guardam a mesma chave
function medRespostaApagar(cf,f,r){
  var st=r?r.status:0,j=r&&r.json,mens=j&&j.mensagem?String(j.mensagem):'',ag=function(){if(window.KlNet&&KlNet.agora)KlNet.agora()};
  var valeu=st===200&&!!j&&j.ok===true;
  if(r&&!(st===200&&!valeu))cf.tentou=false;
  var tiraEFecha=function(txt){S.medicoes=(S.medicoes||[]).filter(function(x){return !x||x.id!==cf.cid});if(txt)toast(txt);ag();cf.resposta=true;if(S.medConf===cf)closeModal();if(S.med){S.med.sujo=true;medEstrutura(false)}return false};
  if(valeu)return tiraEFecha('Cômodo apagado.');
  if(st===404)return tiraEFecha('Este cômodo já foi apagado.');
  if(st===401){toast('Sua sessão terminou. Entre de novo.',true);return false}
  if(!r||st>=500||st===200){toast('Não consegui falar com o servidor. Tente de novo.',true);if(f&&f.isConnected&&S.medConf===cf)openModal(medConfModalHTML());return false}
  if(st===409){if(S.medConf===cf)closeModal();toast('O cômodo mudou. Veja a lista e abra de novo para apagar.',true);ag();return false}
  cf.msg=mens||(st===409?'Este cômodo mudou enquanto você olhava. Confira antes de apagar.':'Não foi possível apagar. Tente de novo.');
  cf.chave=KlNet.novaChave();ag();
  if(f&&f.isConnected&&S.medConf===cf)openModal(medConfModalHTML());
  return false;
}
// a janela de apagar acompanha a ficha: some ou volta a lista (com aviso); v ou "chegou depois" mudou refaz a janela
function medApagarRele(cf,c){
  if(!c){if(cf.tentou)toast('Cômodo apagado.');closeModal();return}
  if(!c.excluido){toast('Este cômodo foi restaurado.',true);closeModal();return}
  var ch=c.chegouDepois===true;
  if(c.v!==cf.v||ch!==(cf.chegouDepois===true)){closeModal();toast('O cômodo mudou. Veja a lista e abra de novo para apagar.',true)}
}
// aviso ao excluir projeto ou cliente com medição: conta as fotos vivas, dos cômodos excluídos também (contrato M5, E7, ponto 3)
function medAvisoExclusao(kind,id){
  var pids=kind==='projeto'?[id]:kind==='cliente'?S.projetos.filter(function(p){return p.clienteId===id}).map(function(p){return p.id}):[];
  var cs=(S.medicoes||[]).filter(function(c){return !!c&&typeof c==='object'&&pids.indexOf(c.projetoId)>=0});
  if(!cs.length)return '';
  var n=cs.reduce(function(s,c){return s+medFotosVivas(c)},0),
    quem=kind==='cliente'?'Os projetos deste cliente têm medição':'Este projeto tem medição',
    fotos=n>1?' com '+n+' fotos':n===1?' com 1 foto':'';
  return quem+fotos+'. Excluir apaga tudo.';
}
// excluir: dois toques; a volta à lista vem antes de gravar, para medRele não dizer que foi outra pessoa (contrato M5, E3, ponto 2)
function medExclui(el){
  var m=S.med,f=el.closest('form'),id=f?f.dataset.id:'',c=id?medComodo(id):null;
  if(!m||!S.canWrite)return;
  if(!c||c.excluido){closeModal();toast('Este cômodo não está mais na lista.');return}
  if(medRascs().length){toast('Há medida por salvar. Corrija ou apague antes de excluir.');return}
  if((S.medFotosPreparo||0)>0){toast('Espere as fotos serem guardadas.');return}
  if(!el.hasAttribute('data-armed')){
    el.setAttribute('data-armed','1');el.textContent='Excluir mesmo?';
    setTimeout(function(){if(el.isConnected&&el.hasAttribute('data-armed')){el.removeAttribute('data-armed');el.textContent='Excluir cômodo'}},4000);
    return;
  }
  closeModal();
  m.comodoId=null;medNovaVisita();medEstrutura(true);medTopo();
  save(function(){return db.collection('medicoes').doc(id).update({excluido:true})},'Cômodo excluído. Dá para restaurar na lista.');
}
// restaurar: volta com todas as medidas; com 20 cômodos vivos, recusa (contrato M5, E3, ponto 4)
function medRestaura(el){
  var m=S.med,id=el.dataset.id,c=id?medComodo(id):null;
  if(!m||!c||!S.canWrite)return;
  if(medComodosVivos(m.projetoId).length>=MED_LIMITE_COMODOS){toast('Este projeto já tem 20 cômodos.');return}
  save(function(){return db.collection('medicoes').doc(id).update({excluido:false})},'Cômodo restaurado.');
}
function medVoltaLista(){
  if(!S.med)return;
  medGravaAberto();
  S.medFotoAberta=false;medMarcaSolta();
  S.med.comodoId=null;
  medNovaVisita();
  medEstrutura(true);
  var p=$('#ficha-med .panel');if(p)p.scrollTop=0;
}
// com rascunho, o primeiro toque em sair não sai: rola até o campo e a faixa diz o que falta. Toque de novo em até 4 s descarta.
// Devolve true quando barrou a saída.
function medSaiBloqueado(el){
  var m=S.med;if(!m||!medRascs().length)return false;
  // quem armou (Esc, Fechar, ‹ Cômodos) é quem confirma: outra ação só arma de novo
  var quem=el&&el.getAttribute?(el.getAttribute('data-action')||'botao'):'esc';
  if(m.sairAte&&Date.now()<m.sairAte&&m.sairQuem===quem){m.rasc={};m.sairAte=0;m.descarta=true;return false}
  m.sairAte=Date.now()+4000;m.sairQuem=quem;
  // só um botão mostra "Sair sem salvar": os outros da ficha voltam ao rótulo (ponto 4)
  document.querySelectorAll('#ficha-med [data-rot0]').forEach(function(x){if(x!==el){x.textContent=x.getAttribute('data-rot0');x.removeAttribute('data-rot0')}});
  if(el){
    if(el.getAttribute('data-rot0')===null)el.setAttribute('data-rot0',el.textContent);
    el.textContent='Sair sem salvar';
    clearTimeout(m.sairT);m.sairT=setTimeout(function(){if(el.isConnected&&el.getAttribute('data-rot0')!==null){el.textContent=el.getAttribute('data-rot0');el.removeAttribute('data-rot0')}},4000);
  }
  var primeiro=Object.keys(m.rasc)[0],campo=primeiro?document.getElementById('med-'+primeiro.replace('.','-')):null;
  if(campo&&campo.scrollIntoView)campo.scrollIntoView({block:'center'});
  medFaixaSelo();
  return true;
}
function medNovo(){
  if(!S.med||!S.canWrite)return;
  if(!db){toast('Armazenamento indisponível nesta visualização.');return}
  if(medComodosVivos(S.med.projetoId).length>=MED_LIMITE_COMODOS){toast('Este projeto já tem 20 cômodos.');return}
  medJanela(null);
}
// + Parede (só outra forma): a primeira letra que não está na tela, com o foco no campo dela
function medNovaParede(){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null;
  if(!c||c.forma!=='outra'||!S.canWrite)return;
  var letras=medLetras(c),prox=MED_LETRAS.split('').find(function(l){return letras.indexOf(l)<0});
  if(!prox)return;
  m.extra.push(prox);m.novas=(m.novas||[]).concat([prox]);
  medEstrutura(true);
  var f=document.getElementById('med-'+medChaveParede(prox)+'-comp');if(f)f.focus();
}
// alturas e anotações: linhas da tela nesta visita (ids). Começa com as que o cômodo já tem; sem altura, uma linha em branco.
// O id sorteado ao tocar em + Altura ou + Anotação não muda. Quem grava é medGravaCampo.
var MED_LIMITE_ITENS=200,MED_LIMITE_ALTURAS=3,MED_LIMITE_FOTOS=40;
function medNovoId(c){
  var a='abcdefghijklmnopqrstuvwxyz0123456789',b=new Uint8Array(8),id;
  do{crypto.getRandomValues(b);id='i_';for(var i=0;i<8;i++)id+=a[b[i]%36]}while(c&&c[id]!==undefined);
  return id;
}
function medIdsDo(c,t){return Object.keys(c).filter(function(k){var v=c[k];return k.indexOf('i_')===0&&!!v&&typeof v==='object'&&!Array.isArray(v)&&!v.apagado&&v.t===t})}
function medItensVivos(c){return medItens(c).length}
function medLinhas(t){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,k=medLista(t);
  if(!m||!c)return [];
  if(!m[k]){m[k]=medIdsDo(c,t);if(t==='altura'&&!m[k].length)m[k].push(medNovoId(c))}
  medIdsDo(c,t).forEach(function(id){if(m[k].indexOf(id)<0)m[k].push(id)});
  if(t==='foto')m[k]=m[k].filter(function(id){return medIdsDo(c,t).indexOf(id)>=0});
  // vão, ponto e obstáculo apagados (pelo colega ou por mim) saem da lista, salvo com rascunho; o que nunca foi gravado fica (contrato M4a, ponto 10)
  if(medAvulso(t))m[k]=m[k].filter(function(id){var o=c[id];return !(o&&typeof o==='object'&&o.apagado===true)||medTemRasc(id)});
  return m[k];
}
function medNovaLinha(t,tipo){
  var m=S.med,c=m&&m.comodoId?medComodo(m.comodoId):null,k=medLista(t);
  if(!m||!c||!S.canWrite||medItensVivos(c)>=MED_LIMITE_ITENS)return;
  if(t==='altura'&&medLinhas('altura').length>=MED_LIMITE_ALTURAS)return;
  var id=medNovoId(c);
  // o tipo do vão (do botão) fica na tela até o vão nascer; o ponto nasce com a escolha do tipo
  if(t==='vao'){m.tipos=m.tipos||{};m.tipos[id]=tipo||'vao'}
  medLinhas(t);m[k].push(id);
  medEstrutura(true);
  var f=document.getElementById('med-'+id+'-'+MED_FOCO_NOVO[t]);if(f)f.focus();
}
function medAlturasHTML(c){
  var ids=medLinhas('altura').filter(function(id){return S.canWrite||medIdsDo(c,'altura').indexOf(id)>=0}),h=ids.map(function(id,i){return medLinhaHTML(id,'altura',i+1)}).join('');
  if(S.canWrite&&ids.length<MED_LIMITE_ALTURAS&&medItensVivos(c)<MED_LIMITE_ITENS)h+='<div class="card-actions"><button class="btn" type="button" data-action="med-altura-mais">+ Altura</button></div>';
  if(!ids.length)h+='<p class="med-vazio">Nenhuma altura medida ainda.</p>';
  return h;
}
function medNotasHTML(c){
  var ids=medLinhas('nota'),h=ids.map(function(id,i){return medLinhaHTML(id,'nota',i+1)}).join('');
  if(!ids.length)h+='<p class="med-vazio">Nenhuma anotação ainda.</p>';
  if(S.canWrite&&medItensVivos(c)<MED_LIMITE_ITENS)h+='<div class="card-actions"><button class="btn" type="button" data-action="med-nota-mais">+ Anotação</button></div>';
  return h;
}
function medLinhaHTML(id,t,n){
  var nome=(t==='altura'?'Altura ':'Anotação ')+n,
    corpo=t==='altura'?
      medCampo(id,'comp','medida','Medida do piso ao teto (mm)',{t:'altura',nome:nome})+medCampo(id,'onde','texto','Onde (ex.: atrás da porta)',{t:'altura',max:200,nome:nome}):
      medCampo(id,'texto','texto','Texto da anotação',{t:'nota',max:1000,area:true,nome:nome});
  return '<div class="med-parede"><h4>'+esc(nome)+'</h4>'+corpo+
    (S.canWrite?'<div class="med-acoes"><button class="btn sm" type="button" data-action="med-remover" data-item="'+esc(id)+'" data-t="'+t+'">Remover</button></div>':'')+'</div>';
}
// Remover: dois toques (o segundo em até 4 s). Grava o item como apagado, sem revVista. Linha que nunca foi gravada só sai da tela.
function medRemove(el){
  var m=S.med,item=el.dataset.item,t=el.dataset.t,c=m&&m.comodoId?medComodo(m.comodoId):null;
  if(!m||!c||!S.canWrite||!item)return;
  if(!db){toast('Armazenamento indisponível nesta visualização.');return}
  if(!el.hasAttribute('data-armed')){
    el.setAttribute('data-armed','1');el.textContent='Remover?';
    setTimeout(function(){if(el.isConnected&&el.hasAttribute('data-armed')){el.removeAttribute('data-armed');el.textContent='Remover'}},4000);
    return;
  }
  var rot=el.dataset.rot,lista=medLista(t);
  if(t==='parede'){m.novas=(m.novas||[]).filter(function(x){return x!==rot});m.extra=(m.extra||[]).filter(function(x){return x!==rot})}
  else m[lista]=(m[lista]||[]).filter(function(x){return x!==item});
  (MED_CAMPOS_ITEM[t]||[]).concat(['tipo']).forEach(function(f){delete m.rasc[item+'.'+f]});
  if(t==='ponto')medCanoApagaRasc(item);
  var atual=c[item]&&typeof c[item]==='object'?c[item]:null;
  if(m.tipos)delete m.tipos[item];
  if(!atual||atual.apagado===true){medEstrutura(true);return}
  var upd={t:t,apagado:true};if(t==='parede')upd.rot=rot;
  var obj={};obj[item]=upd;
  var cid=m.comodoId,pr;
  try{pr=Promise.resolve(db.collection('medicoes').doc(cid).update(obj))}catch(e){pr=Promise.reject(e)}
  medEstrutura(true);
  pr.then(null,function(e){
    // vão, ponto e obstáculo: forma neutra, porque o nome do cartão pode ser de porta, janela, tomada ou viga (contrato M4a, ponto 12)
    var avulso=medAvulso(t),quem=t==='parede'?'Parede '+rot:t==='altura'?'Altura':t==='nota'?'Anotação':(el.dataset.quem||'Item');
    if(S.med!==m||m.comodoId!==cid){toast(avulso?'Não foi possível remover: '+quem+'. Tente de novo.':quem+' não foi removida. Tente de novo.',true);return}
    toast(erro(e)||'Não foi possível remover. Tente de novo.');
    if(t==='parede'){m.novas=(m.novas||[]).concat([rot]);m.extra=(m.extra||[]).concat([rot])}
    else{m[lista]=m[lista]||[];if(m[lista].indexOf(item)<0)m[lista].push(item)} // sem concat: a linha não pode entrar duas vezes (ponto 7)
    m.sujo=true;medEstrutura(false);
  });
}
