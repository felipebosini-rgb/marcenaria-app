/*@@LISTA-INICIO@@ lista de compras a partir do custo previsto fechado, sem tela: tools/teste-lista-compras.js a roda fora do navegador */
// a conta só lê o documento do previsto (o completo, de montar, ou o sem dinheiro, de semDinheiro) e não altera nada
var LISTA_GRUPO_TIPO=['Chapas e madeiras','Fitas de borda','Ferragens','Outros'];
// a unidade que a conta supõe para um item sem unidade (a mesma de unidadePeloTipo em servidor/custo-previsto.js)
var LISTA_UN_TIPO={chapa:'m2',madeira:'m',fita:'m',ferragem:'un'};
function listaRankTipo(l){
  if(l.tipo==='chapa'||l.tipo==='madeira'||l.un==='chapa')return 0;
  if(l.tipo==='fita')return 1;
  if(l.tipo==='ferragem')return 2;
  return 3;
}
// "pode sobrar uma chapa" só vale para chapa inteira (a unidade do cadastro é chapa)
function listaEmChapa(l){return l.un==='chapa'}
function listaSemChapa(tipo,un){return un==='m2'&&tipo==='chapa'}
function listaSemMedida(x){var b=x.base||{};return !(Number(b.area)||Number(b.metros)||Number(b.pecas))}
// sem matéria-prima: a medida que o desenho deu (base), sem a perda do corte
// o singular sai do número que aparece: "1 metro", "1 peça" (1,04 m aparece como "1" e sai no singular)
function listaMetrosTxt(m){var s=n2(m,1);return s+(s==='1'?' metro':' metros')}
function listaPecasTxt(p){var s=n2(p,0);return s+(s==='1'?' peça':' peças')}
function listaBrutaTxt(x){
  var b=x.base||{},a=Number(b.area)||0,m=Number(b.metros)||0,p=Number(b.pecas)||0;
  if(x.tipo==='madeira')return listaMetrosTxt(m)+', '+n2(a,2)+' m²';
  if(x.tipo==='fita')return listaMetrosTxt(m)+' de borda';
  if(x.tipo==='ferragem')return listaPecasTxt(p);
  if(a)return n2(a,2)+' m² de peças';
  if(m)return listaMetrosTxt(m)+' de borda';
  return listaPecasTxt(p);
}
// a coluna de quantidade: a medida bruta quando a linha não tem quantidade (sem matéria-prima e sem qtdManual, ou
// matéria-prima com quantidade 0); senão a quantidade, com até 3 casas (0,125 kg; 0,004)
function listaQtdTxt(l){
  if(l.bruta&&(l.materialId==null||!(Number(l.qtd)>0)))return l.bruta;
  var q=Number(l.qtd)||0;
  if(l.un==='m2')return n2(q,3)+' m²';
  return n2(q,3)+' '+trocaUnPl(UNIDADES[l.un]||l.un||'unidade',q);
}
// a marca de conferir a unidade, sem o parêntese. Com quantidade, diz a medida que ficou de fora
function listaConferirTxt(l){
  if(!l.conferirUnidade)return '';
  return Number(l.qtd)>0?'confira a unidade no cadastro: mais '+l.bruta+' sem quantidade':'confira a unidade no cadastro';
}
// o que deixa o total incompleto, por linha: sem preço, ou com unidade a conferir (a linha sem preço conta só em sem preço)
function listaFaltas(linhas){
  var f={sem:0,conf:0};
  linhas.forEach(function(ln){if(ln.semPreco)f.sem++;else if(ln.conferirUnidade)f.conf++});
  return f;
}
// o trecho " (incompleto: 1 sem preço, 1 com unidade a conferir)", só com as partes que existem; vazio se nada falta
function listaIncompleto(f){
  var p=[];
  if(f&&f.sem)p.push(f.sem+' sem preço');
  if(f&&f.conf)p.push(f.conf+' com unidade a conferir');
  return p.length?' (incompleto: '+p.join(', ')+')':'';
}
// grupos: por fornecedor (padrão) ou por tipo; sem matéria-prima ligada sempre no fim. Dinheiro em centavos ao somar.
function listaCompras(doc,modo){
  var temPrecos=!!doc&&typeof doc.total==='number'&&isFinite(doc.total);
  var itens=doc&&Array.isArray(doc.itens)?doc.itens:[],fora=0,mats=[],porMat={},porDesc={},descs=[],linhas=[],i,x,g,l,k;
  for(i=0;i<itens.length;i++){
    x=itens[i];
    if(!x)continue;
    // o documento de semDinheiro traz só os itens que se compram, sem o campo compra: só o compra falso fica fora
    if(x.compra===false){fora++;continue}
    var qMil=Math.round((Number(x.qtd)||0)*1000),cent=Math.round((Number(x.total)||0)*100),
      // sem preço: a marca da origem ou, com preço no documento, preço zero
      semP=x.precoOrigem==='sem'||x.semPreco===true||(temPrecos&&!(Number(x.preco)>0)),
      // quantidade 0 digitada à mão, ou base toda 0: o item não entra
      sai=qMil===0&&(x.qtdManual===true||listaSemMedida(x)),
      tipoX=x.tipo||null,unX=String(x.un||'');
    if(sai)continue;
    if(x.materialId==null){
      // sem matéria-prima: uma linha por descrição
      k=String(x.desc||'');
      g=Object.prototype.hasOwnProperty.call(porDesc,k)?porDesc[k]:null;
      if(!g){g={desc:k,tipo:null,un:'',qMil:0,cent:0,base:{area:0,metros:0,pecas:0},manual:false,semPreco:false};porDesc[k]=g;descs.push(g)}
      g.tipo=g.tipo||tipoX;
      g.un=g.un||unX;
      g.qMil+=qMil;g.cent+=cent;
      if(x.qtdManual===true)g.manual=true;
      if(semP)g.semPreco=true;
      if(x.base){g.base.area+=Number(x.base.area)||0;g.base.metros+=Number(x.base.metros)||0;g.base.pecas+=Number(x.base.pecas)||0}
    }else{
      k='m'+String(x.materialId);
      g=Object.prototype.hasOwnProperty.call(porMat,k)?porMat[k]:null;
      if(!g){
        g={materialId:x.materialId,nome:String(x.material||'')||String(x.desc||''),tipo:null,un:String(x.un||''),qMil:0,cent:0,n:0,conf:0,tipoConf:null,base:{area:0,metros:0,pecas:0},chapa:x.chapa||null,fornecedor:'',preco:Number(x.preco)||0,semPreco:false,nomesDesenho:[]};
        porMat[k]=g;mats.push(g);
      }
      // o tipo da linha é o primeiro não nulo entre os itens
      g.tipo=g.tipo||tipoX;
      if(qMil>0){g.qMil+=qMil;g.cent+=cent;g.n++}
      else{
        // quantidade 0 com medida no desenho: a unidade do cadastro não bate com a medida. A linha fica, marcada para conferir
        g.conf++;
        g.tipoConf=g.tipoConf||tipoX;
        if(x.base){g.base.area+=Number(x.base.area)||0;g.base.metros+=Number(x.base.metros)||0;g.base.pecas+=Number(x.base.pecas)||0}
      }
      if(!g.fornecedor&&typeof x.fornecedor==='string'&&x.fornecedor.trim())g.fornecedor=x.fornecedor.trim().replace(/\s+/g,' ');
      if(semP)g.semPreco=true;
      if(x.desc&&g.nomesDesenho.indexOf(String(x.desc))<0)g.nomesDesenho.push(String(x.desc));
    }
  }
  descs.forEach(function(d){
    var un=d.un||LISTA_UN_TIPO[d.tipo]||'',
      // a medida do desenho só vale sem qtdManual e com medida na base; senão a linha mostra a quantidade
      bruta=!d.manual&&!listaSemMedida({base:d.base})?listaBrutaTxt({tipo:d.tipo,base:d.base}):null;
    l={materialId:null,nome:d.desc,tipo:d.tipo,un:un,qtd:d.qMil/1000,chapa:null,fornecedor:null,semPreco:d.semPreco,nomesDesenho:[d.desc],somada:false,semChapa:listaSemChapa(d.tipo,un),bruta:bruta,conferirUnidade:false};
    // sem matéria-prima não há preço por unidade (a medida não tem a perda): a linha leva só o total
    if(temPrecos)l.total=d.cent/100;
    linhas.push(l);
  });
  mats.forEach(function(m){
    if(m.qMil===0&&m.conf===0)return;
    l={materialId:m.materialId,nome:m.nome,tipo:m.tipo,un:m.un,qtd:m.qMil/1000,chapa:m.chapa,fornecedor:m.fornecedor||null,semPreco:m.semPreco,nomesDesenho:m.nomesDesenho,somada:m.n>=2,semChapa:listaSemChapa(m.tipo,m.un),bruta:null,conferirUnidade:m.conf>0};
    // a medida que ficou de fora (sem quantidade); com quantidade de outros itens, a linha mostra a soma
    if(m.conf>0)l.bruta=listaBrutaTxt({tipo:m.tipoConf,base:m.base});
    if(temPrecos){l.preco=m.preco;l.total=m.cent/100}
    linhas.push(l);
  });
  var grupos=[],porChave={};
  function grupoDe(chave,nome,ordem){
    if(!Object.prototype.hasOwnProperty.call(porChave,chave)){porChave[chave]={chave:chave,nome:nome,ordem:ordem,linhas:[]};grupos.push(porChave[chave])}
    return porChave[chave];
  }
  linhas.forEach(function(ln){
    var gr,t;
    if(ln.materialId==null)gr=grupoDe('sem-mat','Sem matéria-prima ligada',9);
    else if(modo==='tipo'){t=listaRankTipo(ln);gr=grupoDe('t'+t,LISTA_GRUPO_TIPO[t],t)}
    else if(!normaliza(ln.fornecedor||''))gr=grupoDe('sem-forn','Sem fornecedor conhecido',8);
    else gr=grupoDe('f'+normaliza(ln.fornecedor),ln.fornecedor,0);
    gr.linhas.push(ln);
  });
  grupos.sort(function(a,b){return (a.ordem-b.ordem)||String(a.nome).localeCompare(String(b.nome),'pt-BR')});
  var totalC=0,semPreco=0,semMateria=0,conferir=0,chapaSomada=false;
  var saida=grupos.map(function(gr){
    gr.linhas.sort(function(a,b){return (listaRankTipo(a)-listaRankTipo(b))||String(a.nome).localeCompare(String(b.nome),'pt-BR')});
    var c=0,o;
    gr.linhas.forEach(function(ln){
      if(ln.materialId==null)semMateria++;
      if(ln.semPreco)semPreco++;
      if(ln.conferirUnidade)conferir++;
      if(ln.somada&&listaEmChapa(ln))chapaSomada=true;
      c+=Math.round((ln.total||0)*100);
    });
    totalC+=c;
    o={nome:gr.nome,linhas:gr.linhas,faltas:listaFaltas(gr.linhas)};
    if(temPrecos)o.total=c/100;
    return o;
  });
  return {grupos:saida,total:temPrecos?totalC/100:null,temPrecos:temPrecos,semPreco:semPreco,semMateria:semMateria,conferirUnidade:conferir,faltas:listaFaltas(linhas),fora:doc&&typeof doc.foraDaLista==='number'?doc.foraDaLista:fora,chapaSomada:chapaSomada};
}
// texto puro para copiar ou mandar: sem preço nenhum sem a opção precos (e sem preço quando o documento não tem total)
function listaTexto(L,op){
  op=op||{};
  var grupos=L&&L.grupos?L.grupos:[],todos=op.grupo==null,lista=todos?grupos:(grupos[Number(op.grupo)]?[grupos[Number(op.grupo)]]:[]),
    comPreco=!!op.precos&&!!(L&&L.temPrecos),t=['Lista de compras'+(op.projeto?': '+op.projeto:'')];
  if(op.empresa)t.push(op.empresa);
  t.push('');
  lista.forEach(function(gr,i){
    if(i>0)t.push('');
    t.push(String(gr.nome).toLocaleUpperCase('pt-BR'));
    gr.linhas.forEach(function(ln){
      var s='- '+listaQtdTxt(ln)+': '+ln.nome,c=listaConferirTxt(ln),semQtd=!(Number(ln.qtd)>0);
      if(ln.chapa)s+=' ('+Math.round(Number(ln.chapa.comprimento)||0)+' × '+Math.round(Number(ln.chapa.largura)||0)+' mm)';
      if(c)s+=' ('+c+')';
      if(comPreco){
        // a linha sem quantidade não tem total para somar; a sem matéria-prima não tem "cada"
        if(ln.semPreco)s+=' · sem preço';
        else if(!(ln.conferirUnidade&&semQtd)){
          if(ln.preco!==undefined)s+=' · '+precoTxt(ln.preco)+' cada';
          s+=' · '+precoTxt(ln.total);
        }
      }
      t.push(s);
    });
  });
  if(comPreco){
    var tot=todos?L.total:(lista[0]?lista[0].total:0),falta=todos?L.faltas:(lista[0]?lista[0].faltas:null);
    t.push('','Total: '+precoTxt(tot)+listaIncompleto(falta));
  }
  return t.join('\n');
}
/*@@LISTA-FIM@@*/
/* ----- lista de compras, tela (contrato PR 5, parte B): a conta fica no bloco acima; aqui só se mostra, copia e imprime ----- */
var LISTA_LINK_MAX=4000;
// o estado da janela (projeto, agrupamento, preços e o trecho do texto) fica em S.lista
// na tela Custo, com a alteração não salva, pergunta antes: a janela do custo sai
// aberta pela faixa do Custo (doCusto), pergunta só se o rascunho mudou ou há troca pendente; aberta pelo cartão, não pergunta
function listaAbre(pid,doCusto){
  if(doCusto&&S.custo&&S.custo.pid===pid){
    custoLe();
    if((S.custo.troca||custoRascunho(S.custo.c)!==S.custo.inicio)&&!window.confirm('O que você mudou no custo e não salvou será perdido. Abrir a lista?'))return;
    S.custo=null;
  }
  modalLista(pid);
}
function modalLista(pid){
  var p=projById(pid),atual=previstoAtual(pid);
  if(!p||!atual){toast('Feche o custo previsto para gerar a lista de compras.',true);return}
  // o id guardado é o previsto da lista: um previsto mais novo só aparece no aviso, até "Atualizar lista"
  S.lista={pid:pid,id:atual.id,modo:'fornecedor',precos:false,grupo:'',doc:listaGuardaDoc(atual)};
  openModal(listaHTML(listaDados()));
  listaLinkAtualiza();
}
// o previsto guardado em S.lista (pode já não ser o atual); null se o projeto ou o previsto sumiu
function previstoDoId(pid,id){
  return (S.custosPrevistos||[]).filter(function(x){return x&&x.projetoId===pid&&x.id===id})[0]||null;
}
// cópia do previsto em S.lista.doc: quem não tem proj.custo perde o previsto substituído na coleção, e a lista segue com a cópia
function listaGuardaDoc(prev){return JSON.parse(JSON.stringify(prev))}
// o que a janela mostra: o previsto guardado (ou a cópia, se ele saiu da coleção e há um mais novo); novo=true quando há um previsto mais novo (aviso)
function listaDados(){
  var pid=S.lista&&S.lista.pid,p=projById(pid),prev=S.lista?previstoDoId(pid,S.lista.id):null,atual=previstoAtual(pid);
  if(!prev&&atual&&S.lista.doc&&S.lista.doc.id===S.lista.id)prev=S.lista.doc;
  if(!p||!prev)return null;
  var L=listaCompras(prev,S.lista.modo),pode=!!L.temPrecos&&temPerm('proj.custo');
  return {p:p,prev:prev,L:L,pode:pode,precos:pode&&!!S.lista.precos,novo:!!atual&&atual.id!==prev.id};
}
// o previsto da lista sumiu de vez (não há um mais novo nem o projeto): a janela avisa e não muda
function listaSemPrevisto(){toast('Este previsto não está mais disponível. Feche a janela e abra de novo.',true)}
// o aviso de previsto mais novo (no alto da janela)
function listaNovoHTML(){
  return '<div id="lista-novo" class="banner warn"><span>Há um previsto mais novo.</span><span class="sp"></span><button type="button" class="btn sm" data-action="lista-atualizar">Atualizar lista</button></div>';
}
// o aviso entra ou sai quando o previsto muda, sem refazer o texto que a pessoa pode ter editado
function listaAvisoNovo(){
  var m=$('#modal .modal');if(!m||!S.lista||!m.querySelector('[data-lista]'))return;
  var d=listaDados(),tem=$('#lista-novo');
  if(d&&d.novo&&!tem)m.querySelector('h2').insertAdjacentHTML('afterend',listaNovoHTML());
  else if((!d||!d.novo)&&tem)tem.remove();
}
// texto editado à mão: antes de refazer (agrupamento, preços, trecho ou atualização), pergunta; recusar mantém o texto
function listaPodeRefazer(){
  var t=$('#lista-texto'),d=listaDados();
  if(!t||!d||t.value===listaTxtAtual(d))return true;
  return window.confirm('O texto que você editou será refeito. Continuar?');
}
// "Atualizar lista": passa a usar o previsto mais novo (o agrupamento e a caixa de preços ficam; o trecho volta a Tudo)
function listaAtualiza(){
  if(!S.lista)return;
  var atual=previstoAtual(S.lista.pid);
  if(!atual||!projById(S.lista.pid)){listaSemPrevisto();return}
  if(!listaPodeRefazer())return;
  S.lista.id=atual.id;S.lista.doc=listaGuardaDoc(atual);S.lista.grupo='';
  listaRedesenha();
}
// o texto para mandar: o trecho escolhido (Tudo ou um grupo), com preço só se a caixa estiver marcada
function listaTxtAtual(d){
  var g=S.lista.grupo;
  return listaTexto(d.L,{projeto:d.p.nome,empresa:(S.marca&&S.marca.nome)||'',precos:d.precos,grupo:g===''?null:Number(g)});
}
// as notas do rodapé (na janela e na folha impressa)
function listaNotas(d){
  var L=d.L,n=[];
  n.push(L.fora?(L.fora===1?'Fora da lista: 1 item à mão (como frete) e a mão de obra.':'Fora da lista: '+L.fora+' itens à mão (como frete) e a mão de obra.'):'A mão de obra não entra na lista.');
  if(d.precos&&L.semPreco)n.push(L.semPreco===1?'1 material sem preço: o total está incompleto.':L.semPreco+' materiais sem preço: o total está incompleto.');
  if(L.conferirUnidade){
    var cf=L.conferirUnidade===1?'1 material com unidade a conferir: a quantidade não pôde ser calculada.':L.conferirUnidade+' materiais com unidade a conferir: a quantidade não pôde ser calculada.';
    // com preços à vista, a nota diz que o total ficou incompleto
    n.push(d.precos?cf+' O total está incompleto.':cf);
  }
  if(L.semMateria)n.push(L.semMateria===1?'1 material do desenho sem matéria-prima ligada: a medida é a das peças, sem a perda do corte.':L.semMateria+' materiais do desenho sem matéria-prima ligada: a medida é a das peças, sem a perda do corte.');
  return n;
}
// material: nome, tamanho da chapa, nomes do desenho que diferem e as marcas de cada linha
function listaMatHTML(ln,folha){
  var h='<b>'+esc(ln.nome)+'</b>';
  if(ln.chapa)h+=' <span class="small muted">'+Math.round(Number(ln.chapa.comprimento)||0)+' × '+Math.round(Number(ln.chapa.largura)||0)+' mm</span>';
  var outros=(ln.nomesDesenho||[]).filter(function(x){return normaliza(x)!==normaliza(ln.nome)});
  if(outros.length)h+='<div class="small muted">no desenho: '+outros.map(function(x){return esc(x)}).join(', ')+'</div>';
  // a dica de cadastrar como chapa é da tela: não sai no papel
  if(ln.semChapa&&!folha)h+='<div class="small muted">cadastre como chapa para ver chapas inteiras</div>';
  if(ln.conferirUnidade)h+='<div class="small"><b>confira a unidade no cadastro: o desenho dá '+esc(ln.bruta||'')+'</b></div>';
  if(ln.somada&&listaEmChapa(ln))h+='<div class="small muted">soma de '+(ln.nomesDesenho.length>=2?ln.nomesDesenho.length+' nomes do desenho':'vários itens do desenho')+': pode sobrar uma chapa</div>';
  return h;
}
// o total de uma linha na tabela: "—" quando a unidade está a conferir e a quantidade é 0 (o R$ 0,00 não diria nada)
function listaTotTxt(ln){return ln.conferirUnidade&&!(Number(ln.qtd)>0)?'—':money(ln.total)}
// a tabela de um grupo; na folha impressa, a primeira coluna é o quadradinho para marcar
function listaTabelaHTML(gr,precos,folha){
  var h='<div class="tbl-wrap"><table class="tbl"><thead><tr>'+(folha?'<th></th>':'')+'<th>Material</th><th class="r">Quantidade</th>'+(precos?'<th class="r l-pre">Preço<span class="lf-tv"> e total</span></th><th class="r l-tot">Total</th>':'')+'</tr></thead><tbody>';
  gr.linhas.forEach(function(ln){
    h+='<tr>'+(folha?'<td><span class="lf-quad" aria-hidden="true"></span></td>':'')+'<td>'+listaMatHTML(ln,folha)+'</td><td class="r num">'+esc(listaQtdTxt(ln))+'</td>';
    // com preços, a célula de preço leva o total embaixo para a tela estreita (.lf-tv); fora dela, o total tem a coluna própria
    if(precos){
      if(ln.semPreco)h+='<td class="r small l-pre">sem preço</td><td class="r num l-tot"></td>';
      else h+='<td class="r num l-pre">'+(ln.preco===undefined?'':'<div>'+esc(precoTxt(ln.preco))+'</div>')+'<div class="lf-tv">'+listaTotTxt(ln)+'</div></td><td class="r num l-tot">'+listaTotTxt(ln)+'</td>';
    }
    h+='</tr>';
  });
  h+='</tbody></table></div>';
  if(precos)h+='<p class="small num">Total do grupo: <b>'+money(gr.total)+'</b>'+listaIncompleto(gr.faltas)+'</p>';
  return h;
}
function listaHTML(d){
  var L=d.L,p=d.p,prev=d.prev,h='',sel;
  // data-lista: marca a janela da lista para o aviso de previsto novo (com ou sem linhas)
  h+='<h2 data-lista>Lista de compras</h2>'+(d.novo?listaNovoHTML():'')+'<p class="lead">'+esc(p.nome)+' · '+esc(nomeCliente(p.clienteId))+'</p>';
  h+='<p class="small muted">Do previsto fechado em '+custoQuandoTxt(prev.fechadoEm)+(prev.fechadoPor?' por '+esc(prev.fechadoPor):'')+'.</p>';
  if(temPerm('proj.custo')&&p.custo&&custoDifere(p.custo,prev))h+='<div class="banner warn"><span>O custo mudou depois deste previsto. A lista não mostra essas mudanças.</span></div>';
  if(!L.grupos.length)return h+'<p>Não há material para comprar neste previsto.</p><div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Fechar</button></div>';
  h+='<div class="two">'+fld('lista-modo','Agrupar por','<select id="lista-modo">'+opt('fornecedor','Fornecedor',S.lista.modo==='fornecedor')+opt('tipo','Tipo',S.lista.modo==='tipo')+'</select>')+'</div>'+
    (d.pode?'<label class="chk"><input type="checkbox" id="lista-precos"'+(d.precos?' checked':'')+'> Mostrar preços</label>':'');
  L.grupos.forEach(function(gr){h+='<h3 class="cs-h lf-h">'+esc(gr.nome)+'</h3>'+listaTabelaHTML(gr,d.precos,false)});
  if(d.precos)h+='<p class="small num">Total: <b>'+money(L.total)+'</b>'+listaIncompleto(L.faltas)+'</p>';
  h+=listaNotas(d).map(function(t){return '<p class="hint">'+esc(t)+'</p>'}).join('');
  sel=opt('','Tudo',S.lista.grupo==='')+L.grupos.map(function(gr,i){return opt(String(i),gr.nome,String(S.lista.grupo)===String(i))}).join('');
  h+='<h3 class="cs-h lf-h">Texto para mandar</h3>'+
    fld('lista-grupo','Trecho','<select id="lista-grupo">'+sel+'</select>')+
    fld('lista-texto','Texto','<textarea id="lista-texto" rows="10">'+esc(listaTxtAtual(d))+'</textarea>','O WhatsApp abre com o texto e você escolhe o contato.')+
    '<div class="actions"><button type="button" class="btn" data-action="lista-copiar">Copiar</button><button type="button" class="btn" data-action="lista-imprimir">Imprimir</button>'+
    '<a id="lista-wa" class="btn primary" data-action="lista-wa" target="_blank" rel="noopener">Abrir no WhatsApp</a><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Fechar</button></div>';
  return h;
}
// redesenha o conteúdo da janela (agrupamento, preços); a janela continua aberta
function listaRedesenha(){
  var m=$('#modal .modal'),d=listaDados();
  if(!m||!d)return;
  m.innerHTML=listaHTML(d);
  listaLinkAtualiza();
}
// o trecho escolhido muda o texto; o texto editado muda o link
function listaAtualizaTexto(){
  var t=$('#lista-texto'),d=listaDados();
  if(!t||!d)return;
  t.value=listaTxtAtual(d);
  listaLinkAtualiza();
}
function listaLinkAtualiza(){
  var a=$('#lista-wa'),t=$('#lista-texto');
  if(!a||!t)return;
  a.setAttribute('href','https://wa.me/?text='+encodeURIComponent(t.value));
}
// o link do WhatsApp só serve para texto curto: acima do limite, copia o texto e avisa
function listaWa(e){
  var t=$('#lista-texto');if(!t)return;
  if(encodeURIComponent(t.value).length<=LISTA_LINK_MAX)return;
  if(e)e.preventDefault();
  copiarTexto(t.value).then(function(ok){toast(ok?'A lista é grande demais para o link. O texto foi copiado: cole na conversa.':'A lista é grande demais para o link. Copie o texto e cole na conversa.',!ok)});
}
function listaCopia(){
  var t=$('#lista-texto');if(!t)return;
  copiarTexto(t.value).then(function(ok){toast(ok?'Lista copiada.':'Não consegui copiar. Selecione o texto e copie.',!ok)});
}
// a folha impressa: empresa, projeto, cliente, data do previsto, um quadradinho por linha, preços só com a caixa marcada
function listaFolhaHTML(d){
  var L=d.L,p=d.p,h='';
  h+=(S.marca&&S.marca.nome?'<p class="small">'+esc(S.marca.nome)+'</p>':'')+
    '<h1>Lista de compras</h1>'+
    '<p>Projeto: '+esc(p.nome)+'<br>Cliente: '+esc(nomeCliente(p.clienteId))+'<br>Do previsto fechado em '+custoQuandoTxt(d.prev.fechadoEm)+'</p>';
  L.grupos.forEach(function(gr){h+='<h2>'+esc(gr.nome)+'</h2>'+listaTabelaHTML(gr,d.precos,true)});
  if(d.precos)h+='<p><b>Total: '+money(L.total)+'</b>'+listaIncompleto(L.faltas)+'</p>';
  h+=listaNotas(d).map(function(t){return '<p class="small">'+esc(t)+'</p>'}).join('');
  return h;
}
// a folha sai no primeiro toque, clique ou tecla depois do afterprint (que pode vir cedo, no iPad e no Android),
// ao fechar a janela ou antes de montar outra. Nunca duas folhas.
var LISTA_FOLHA_PRONTA=false;
var LISTA_FOLHA_EVENTOS=['pointerdown','touchstart','click','keydown'];
function listaFolhaSai(){
  LISTA_FOLHA_PRONTA=false;
  document.documentElement.classList.remove('imprimindo-lista');
  document.body.classList.remove('imprimindo-lista');
  var x=$('#folha-lista');if(x)x.remove();
  window.removeEventListener('afterprint',listaFolhaDepois);
  LISTA_FOLHA_EVENTOS.forEach(function(t){document.removeEventListener(t,listaFolhaToque,true)});
}
function listaFolhaDepois(){
  LISTA_FOLHA_PRONTA=true;
  LISTA_FOLHA_EVENTOS.forEach(function(t){document.addEventListener(t,listaFolhaToque,true)});
}
function listaFolhaToque(){if(LISTA_FOLHA_PRONTA)listaFolhaSai()}
// monta a folha no body (fora da janela), liga a classe que só o CSS de impressão usa; quem chama manda imprimir (folhaManda)
function folhaMonta(html){
  listaFolhaSai();
  var f=document.createElement('div');f.id='folha-lista';f.innerHTML=html;
  document.body.appendChild(f);
  document.documentElement.classList.add('imprimindo-lista');
  document.body.classList.add('imprimindo-lista');
  window.addEventListener('afterprint',listaFolhaDepois);
  return f;
}
// chama a impressão; se o navegador recusar, tira a folha e avisa
function folhaManda(){
  try{window.print()}catch(err){listaFolhaSai();toast('Não consegui abrir a impressão.',true)}
}
function listaImprimir(){
  var d=listaDados();
  if(!d){listaSemPrevisto();return}
  folhaMonta(listaFolhaHTML(d));
  folhaManda();
}
document.addEventListener('change',function(e){
  var t=e.target;
  if(!S.lista||!t||!t.id)return;
  if(t.id!=='lista-modo'&&t.id!=='lista-precos'&&t.id!=='lista-grupo')return;
  // sem previsto não há tabela nem texto para refazer: o seletor volta ao valor anterior e a pessoa é avisada
  if(!listaDados()){
    if(t.id==='lista-modo')t.value=S.lista.modo;
    else if(t.id==='lista-precos')t.checked=!!S.lista.precos;
    else t.value=String(S.lista.grupo);
    listaSemPrevisto();
    return;
  }
  // o texto editado à mão pergunta antes de ser refeito; recusar volta a escolha anterior
  if(t.id==='lista-modo'){if(!listaPodeRefazer()){t.value=S.lista.modo;return}S.lista.modo=t.value;S.lista.grupo='';listaRedesenha();return}
  if(t.id==='lista-precos'){if(!listaPodeRefazer()){t.checked=!!S.lista.precos;return}S.lista.precos=t.checked;listaRedesenha();return}
  if(t.id==='lista-grupo'){if(!listaPodeRefazer()){t.value=String(S.lista.grupo);return}S.lista.grupo=t.value;listaAtualizaTexto()}
});
document.addEventListener('input',function(e){if(S.lista&&e.target&&e.target.id==='lista-texto')listaLinkAtualiza()});
