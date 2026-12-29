/*@@CUSTO-INICIO@@ funções de cálculo do custo e do preço, sem tela: tools/teste-custo.js as roda fora do navegador */
function lerCSV(t){
  t=String(t).replace(/^﻿/,'');
  var l1=t.split(/\r?\n/)[0]||'',sep=[';','\t',','].map(function(s){return [s,l1.split(s).length]}).sort(function(a,b){return b[1]-a[1]})[0][0];
  var linhas=[],cel='',lin=[],aspas=false;
  for(var i=0;i<t.length;i++){
    var c=t[i];
    if(aspas){if(c==='"'){if(t[i+1]==='"'){cel+='"';i++}else aspas=false}else cel+=c}
    else if(c==='"')aspas=true;
    else if(c===sep){lin.push(cel);cel=''}
    else if(c==='\n'||c==='\r'){if(c==='\r'&&t[i+1]==='\n')i++;lin.push(cel);cel='';if(lin.some(function(x){return x.trim()}))linhas.push(lin);lin=[]}
    else cel+=c;
  }
  lin.push(cel);if(lin.some(function(x){return x.trim()}))linhas.push(lin);
  return linhas;
}
// "1 200,5 mm", "48 cm", "1.2 m", "18" → milímetros
function emMM(v){
  v=String(v==null?'':v).trim();if(!v||v==='-')return 0;
  var u=(/(mm|cm|m|"|in|')\s*$/i.exec(v)||[])[1]||'mm',s=v.replace(/[^\d.,]/g,'');
  if(s.indexOf(',')>=0&&s.indexOf('.')>=0)s=s.lastIndexOf(',')>s.lastIndexOf('.')?s.replace(/\./g,'').replace(',','.'):s.replace(/,/g,'');
  else if(s.indexOf(',')>=0)s=s.replace(',','.');
  else if(/^\d{1,3}(\.\d{3})+$/.test(s))s=s.replace(/\./g,'');
  var n=parseFloat(s);if(!isFinite(n))return 0;
  return n*({mm:1,cm:10,m:1000,'"':25.4,'in':25.4,"'":304.8}[u.toLowerCase()]||1);
}
function lerOpenCutList(texto){
  var L=lerCSV(texto);if(L.length<2)throw new Error('O arquivo está vazio.');
  var H=L[0].map(normaliza),acha=function(re,nao){for(var i=0;i<H.length;i++)if(re.test(H[i])&&!(nao&&nao.test(H[i])))return i;return -1};
  var iMat=acha(/material|materia/,/tipo|type|borda|edge|chant/),iTipo=acha(/(tipo|type).*(material|materia)|(material|materia).*(tipo|type)/);
  var iQtd=acha(/^(quant|qty|qtd|count|qte|nombre|quantidade)/);
  // medidas de corte (com a sobra que o OpenCutList põe para esquadrejar) são o que sai da chapa; sem elas, as finais
  var iComp=acha(/(comprimento|length|longueur).*(corte|cutting)|(corte|cutting).*(comprimento|length|longueur)/,/borda|edge/);if(iComp<0)iComp=acha(/comprimento|length|longueur/,/bbox|debit|borda|edge/);
  var iLarg=acha(/(largura|width|largeur).*(corte|cutting)|(corte|cutting).*(largura|width|largeur)/,/borda|edge/);if(iLarg<0)iLarg=acha(/largura|width|largeur/,/bbox|debit|borda|edge/);
  var iEsp=acha(/espessura|thickness|epaisseur/,/corte|cutting|bbox|debit/);if(iEsp<0)iEsp=acha(/espessura|thickness|epaisseur/);
  if(iMat<0)throw new Error('Não achei a coluna de material. Exporte a lista de corte do OpenCutList em CSV.');
  // ambiente (cozinha, dormitório…): etiqueta, camada ou módulo da peça no SketchUp; com várias, vale a primeira
  var iAmb=acha(/^(tag|tags|etiqueta|etiquetas|camada|camadas|layer|layers|ambiente|ambientes|modulo|modulos|module|modules)$/);
  var bordas=[];H.forEach(function(h,i){if(/borda|edge|chant|fita/.test(h)){var lado=/ymin|ymax|frente|fren|tras|front|back|avant|arriere/.test(h)?'comp':/xmin|xmax|esquerd|direit|left|right|gauche|droite/.test(h)?'larg':null;if(lado)bordas.push({i:i,lado:lado})}});
  // borda inclinada do canto diagonal (CAD): a fita e o comprimento dela, na mesma linha; cada linha com as duas soma à fita daquele nome
  var iFitaInc=acha(/^fita da borda inclinada$/),iCompInc=acha(/^comprimento da borda inclinada$/);
  var grupos=Object.create(null),fitas=Object.create(null),ambNome=Object.create(null),linhas=0;
  L.slice(1).forEach(function(r){
    var mat=String(r[iMat]||'').trim();if(!mat)return;
    var q=iQtd>=0?(parseFloat(String(r[iQtd]).replace(',','.'))||1):1,c=iComp>=0?emMM(r[iComp]):0,w=iLarg>=0?emMM(r[iLarg]):0,e=iEsp>=0?Math.round(emMM(r[iEsp])):0;
    var tipo=iTipo>=0?normaliza(r[iTipo]):'';
    var amb=iAmb>=0?String(r[iAmb]||'').split(/[,;|]/)[0].trim():'';
    // "Cozinha" e "cozinha" são o mesmo ambiente: vale o nome da primeira peça
    if(amb){var ak=normaliza(amb);amb=ambNome[ak]||(ambNome[ak]=amb)}
    var noAmb=function(o,area,metros,pecas){if(!amb)return;var A=o.amb||(o.amb=Object.create(null)),a=A[amb]||(A[amb]={area:0,metros:0,pecas:0});a.area+=area;a.metros+=metros;a.pecas+=pecas};
    var ferr=/hardware|ferrag|quincaill|acessor/.test(tipo)||(!c&&!w);
    // madeira maciça e peças dimensionais (ripas, sarrafos) se compram por metro ou por m³, não por chapa
    var macica=/macic|solid|dimension|massif/.test(tipo);
    var k=mat+(ferr||!e?'':' · '+e+' mm');
    var g=grupos[k]||(grupos[k]={nome:mat,desc:k,tipo:ferr?'ferragem':macica?'madeira':'chapa',area:0,metros:0,pecas:0,esp:e});
    g.pecas+=q;if(!ferr){g.area+=c*w/1e6*q;g.metros+=c/1000*q}
    noAmb(g,ferr?0:c*w/1e6*q,ferr?0:c/1000*q,q);
    bordas.forEach(function(b){var v=String(r[b.i]||'').trim();if(!v||v==='-'||v==='0')return;var f=fitas[v]||(fitas[v]={nome:v,desc:'Fita: '+v,tipo:'fita',metros:0});var mf=(b.lado==='comp'?c:w)/1000*q;f.metros+=mf;noAmb(f,0,mf,0)});
    if(iFitaInc>=0&&iCompInc>=0){var nomeInc=String(r[iFitaInc]||'').trim(),lenInc=emMM(r[iCompInc]);if(nomeInc&&lenInc>0){var fi=fitas[nomeInc]||(fitas[nomeInc]={nome:nomeInc,desc:'Fita: '+nomeInc,tipo:'fita',metros:0}),mi=lenInc/1000*q;fi.metros+=mi;noAmb(fi,0,mi,0)}}
    linhas++;
  });
  return {grupos:Object.values(grupos).concat(Object.values(fitas)),linhas:linhas};
}
function achaMaterial(nome){
  var n=normaliza(nome);
  return S.materiais.find(function(m){return (m.nomesSketchup||[]).some(function(x){return normaliza(x)===n})})||S.materiais.find(function(m){return normaliza(m.nome)===n});
}
// quantidade na unidade da matéria-prima, com a perda do corte
function qtdCusto(it,m,perda,folga){
  if(it.qtdManual||!it.base)return Number(it.qtd)||0;
  var b=it.base,un=m?m.unidade:(it.tipo==='fita'?'m':it.tipo==='ferragem'?'un':it.tipo==='madeira'?'m':'m2');
  var sobra=it.tipo==='fita'?folga:perda; // fita: folga; chapa e madeira: perda do corte
  if(un==='chapa')return b.area?Math.ceil(b.area*(1+perda/100)/areaChapa(m)-1e-9):0;
  if(un==='m2')return Math.round(b.area*(1+sobra/100)*100)/100;
  if(un==='m')return Math.round((b.metros||0)*(1+sobra/100)*10)/10;
  return b.pecas||0;
}
// foto da matéria-prima usada na conta: preço, unidade e tamanho da chapa de hoje (o que o custo guarda em precoSalvo)
function fotoPreco(m,id){
  if(!m)return {materialId:id,nome:'',preco:null,unidade:null,em:todayISO()};
  var f={materialId:id,nome:m.nome||'',preco:typeof m.preco==='number'?m.preco:null,unidade:m.unidade||null,em:todayISO()};
  if(m.unidade==='chapa'){f.comprimentoChapa=Number(m.comprimentoChapa)||2750;f.larguraChapa=Number(m.larguraChapa)||1850}
  return f;
}
// a conta usa a foto salva em cada item: dentro de um custo, cada matéria-prima tem um preço só (o guardado em c.guardados, só em memória)
function custoCalc(c){
  var tot=0,g=c.guardados||(c.guardados=Object.create(null));
  c.itens.forEach(function(it){
    if(!it.materialId||!it.precoSalvo||it.precoSalvo.materialId!==it.materialId)return;
    if(!g[it.materialId])g[it.materialId]=it.precoSalvo;
    it.precoSalvo=g[it.materialId];
  });
  c.itens.forEach(function(it){
    if(!it.materialId){delete it.precoSalvo;return}
    if(it.precoSalvo&&it.precoSalvo.materialId===it.materialId)return;
    it.precoSalvo=g[it.materialId]||(g[it.materialId]=fotoPreco(matById(it.materialId),it.materialId));
  });
  c.itens.forEach(function(it){
    var m=it.precoSalvo&&it.precoSalvo.unidade?it.precoSalvo:null;
    it.qtd=qtdCusto(it,m,c.perda,c.folga);
    it.preco=it.precoSalvo&&typeof it.precoSalvo.preco==='number'?it.precoSalvo.preco:(Number(it.precoManual)||0);
    it.un=m?(UNIDADES[m.unidade]||m.unidade):(it.un||'');
    it.unBase=m?m.unidade:null;
    it.total=Math.round(it.qtd*it.preco*100)/100;tot+=it.total;
  });
  c.materiais=Math.round(tot*100)/100;
  // mão de obra: (horas de produção + horas de montagem) × valor da hora (o do projeto ou, sem ele, o padrão da empresa)
  var hs=c.horas||{},pos=function(v){v=Number(v);return v>0&&isFinite(v)?v:0};
  var vh=hs.valorHora!=null?pos(hs.valorHora):(S.precif&&S.precif.valorHora!=null?pos(S.precif.valorHora):0);
  c.valorHora=vh;c.horasTot=pos(hs.producao)+pos(hs.montagem);c.maoObra=Math.round(c.horasTot*vh*100)/100;
  c.total=Math.round((c.materiais+c.maoObra)*100)/100;return c;
}
// quantas matérias-primas distintas entram como R$ 0,00 por falta de preço (chamar depois de custoCalc): preço zero ou sem preço
// em algum item dela (como o servidor, que conta o preço 0 do cadastro como sem preço)
function custoSemPreco(c){
  var vistos=Object.create(null),n=0;
  c.itens.forEach(function(it){
    if(!it.materialId||vistos[it.materialId])return;
    if(!(Number(it.preco)>0)){vistos[it.materialId]=true;n++}
  });
  return n;
}
// rateio de centavos pelo maior resto: as partes somam exatamente o total
function rateioPesos(totalC,pesos){
  var soma=pesos.reduce(function(t,p){return t+(p>0?p:0)},0);if(!(soma>0))return pesos.map(function(_,i){return i===pesos.length-1?totalC:0});
  var base=pesos.map(function(p){return Math.floor(totalC*(p>0?p:0)/soma)}),resto=totalC-base.reduce(function(t,v){return t+v},0);
  pesos.map(function(p,i){return {i:i,f:totalC*(p>0?p:0)/soma-base[i]}}).sort(function(a,b){return b.f-a.f||a.i-b.i}).slice(0,resto).forEach(function(x){base[x.i]++});
  return base;
}
/* Composição do preço sugerido ("preço por dentro"): cada porcentagem sai do preço de venda.
   preço = custo ÷ (1 − (DAS + despesas fixas + RT + comissão + frete + margem)). Cada parte é a porcentagem dela
   sobre o preço, em centavos; o lucro é o que sobra, então materiais + mão de obra + partes + lucro = preço. */
function composicaoPreco(materiais,maoObra,q,rt){
  q=q||{};rt=Math.min(Math.max(Number(rt)||0,0),0.5);
  var pc={das:Number(q.aliquotaDas)||0,fixos:Number(q.fixos)||0,rt:rt,comissao:Number(q.comissao)||0,frete:Number(q.frete)||0},margem=Number(q.margem)||0;
  var semLucro=pc.das+pc.fixos+pc.rt+pc.comissao+pc.frete,soma=semLucro+margem;
  if(!(soma<0.95))return null;
  var matC=Math.round(Number(materiais||0)*100),moC=Math.round(Number(maoObra||0)*100),custoC=matC+moC;
  var precoC=Math.round(custoC/(1-soma)),r={materiais:matC/100,maoObra:moC/100},K=Object.keys(pc);
  // o que passa do custo é repartido entre as porcentagens (e a margem, que vira o lucro) pelo maior resto:
  // cada parte fica a 1 centavo da porcentagem dela sobre o preço e nenhuma fica negativa
  var partes=rateioPesos(precoC-custoC,K.map(function(k){return pc[k]}).concat([margem]));
  K.forEach(function(k,i){r[k]=partes[i]/100});
  r.lucro=partes[K.length]/100;r.preco=precoC/100;r.minimo=Math.round(custoC/(1-semLucro))/100;r.pct=pc;r.margem=margem;
  return r;
}
// custo por ambiente: cada item do OpenCutList com ambiente é rateado pela medida que vira a quantidade (área, metros ou peças);
// itens à mão, sem ambiente e a mão de obra ficam em "Geral"
function custoPorAmbiente(c){
  var por=Object.create(null),ordem=[],soma=function(a,v){if(!(a in por)){por[a]=0;ordem.push(a)}por[a]+=v};
  var temAmb=c.itens.some(function(it){return it.base&&it.base.amb&&Object.keys(it.base.amb).length});
  if(!temAmb)return null;
  c.itens.forEach(function(it){
    var tC=Math.round((it.total||0)*100),A=it.base&&it.base.amb?Object.keys(it.base.amb):[];
    if(!A.length){soma('Geral',tC);return}
    var un=it.unBase||(it.tipo==='fita'||it.tipo==='madeira'?'m':it.tipo==='ferragem'?'un':'m2');
    var med=un==='chapa'||un==='m2'?'area':un==='m'?'metros':'pecas';
    var pesos=A.map(function(a){return Number(it.base.amb[a][med])||0}),tot=pesos.reduce(function(t,v){return t+v},0);
    var dentro=Number(it.base[med])||0;
    // parte da medida sem ambiente (peças sem etiqueta) vai para "Geral"
    if(dentro>tot+1e-9){A=A.concat(['Geral']);pesos=pesos.concat([dentro-tot])}
    rateioPesos(tC,pesos).forEach(function(v,i){soma(A[i],v)});
  });
  if(c.maoObra)soma('Geral',Math.round(c.maoObra*100));
  return ordem.sort(function(a,b){return (a==='Geral')-(b==='Geral')}).map(function(a){return {nome:a,custo:por[a]/100}});
}
// cada matéria-prima do custo comparada com o cadastro de agora (não altera c): 'excluida', 'semPreco' ou 'mudou'
function custoCompara(c){
  var vistos=Object.create(null),L=[];
  c.itens.forEach(function(it){
    var id=it.materialId,f=it.precoSalvo;
    if(!id||!f||vistos[id])return;
    vistos[id]=true;
    var m=matById(id),fp=typeof f.preco==='number'?f.preco:null;
    if(!m){
      // zerado: sem preço na foto e nenhum item dela com preço digitado à mão
      var zerado=fp===null&&c.itens.some(function(i){return i.materialId===id&&!(Number(i.precoManual)>0)});
      L.push({materialId:id,nome:f.nome||'Matéria-prima excluída',tipo:'excluida',antes:fp,agora:null,unAntes:f.unidade||null,unAgora:null,unidadeMudou:false,zerado:zerado});return}
    var hoje=fotoPreco(m,id),tipo=null;
    if(typeof m.preco!=='number'){if(fp!==null)tipo='semPreco'}
    else if(fp!==hoje.preco||f.unidade!==hoje.unidade||(hoje.unidade==='chapa'&&(f.comprimentoChapa!==hoje.comprimentoChapa||f.larguraChapa!==hoje.larguraChapa)))tipo='mudou';
    if(tipo)L.push({materialId:id,nome:m.nome||f.nome||'',tipo:tipo,antes:fp,agora:hoje.preco,unAntes:f.unidade||null,unAgora:hoje.unidade,unidadeMudou:f.unidade!==hoje.unidade});
  });
  return L;
}
// o que mudou desde o que está salvo: a lista, o total com os preços de hoje e a diferença (em centavos). Não altera c.
function custoMudancas(c){
  var L=custoCompara(c),cp=JSON.parse(JSON.stringify(c));
  delete cp.guardados;
  var total=custoAtualizaPrecos(cp).total;
  return {lista:L,total:total,diferenca:Math.round((total-c.total)*100)/100};
}
// renova a foto (preço, unidade, tamanho e data) de toda matéria-prima que existe e tem preço hoje; excluída e sem preço mantêm a foto e a data antigas
function custoAtualizaPrecos(c){
  var feitos=Object.create(null);
  c.itens.forEach(function(it){
    var id=it.materialId,m=id?matById(id):null;
    if(!m||typeof m.preco!=='number'||feitos[id])return;
    feitos[id]=true;
    c.itens.forEach(function(j){if(j.materialId===id)j.precoSalvo=fotoPreco(m,id)});
    if(c.guardados)delete c.guardados[id];
  });
  return custoCalc(c);
}
// projeto salvo antes de o custo guardar a foto dos preços: devolve o salvo e o total com os preços de hoje, se diferem
function custoLegado(custo){
  if(!custo||typeof custo.total!=='number'||custo.precosEm||!(custo.itens||[]).some(function(i){return i.materialId}))return null;
  var cp=JSON.parse(JSON.stringify(custo));
  if(cp.perda==null)cp.perda=15;if(cp.folga==null)cp.folga=10;
  cp.itens.forEach(function(i){delete i.precoSalvo});
  var hoje=custoCalc(cp).total;
  return Math.round(hoje*100)!==Math.round(custo.total*100)?{salvo:custo.total,hoje:hoje,em:custo.atualizadoEm||null,semPreco:custoSemPreco(cp)}:null;
}
// a data mais antiga e a mais nova entre as fotos dos itens (ou null, sem matéria-prima)
function custoDatasPrecos(c){
  var ds=[];c.itens.forEach(function(it){if(it.materialId&&it.precoSalvo&&it.precoSalvo.em)ds.push(it.precoSalvo.em)});
  ds.sort();return ds.length?{de:ds[0],ate:ds[ds.length-1]}:null;
}
function custoPrecosEm(c){var d=custoDatasPrecos(c);return d?d.de:todayISO()}
// matérias-primas que mudaram de unidade e estão em item digitado à mão ou sem base: nomes separados por vírgula ('' se nenhuma)
function custoNomesUnidade(c){
  var nomes=custoCompara(c).filter(function(x){return x.tipo==='mudou'&&x.unidadeMudou&&c.itens.some(function(i){return i.materialId===x.materialId&&(i.qtdManual||!i.base)})}).map(function(x){return x.nome});
  return nomes.join(', ');
}
// itens da lista do OpenCutList lidos do CSV: a matéria-prima casa pelo nome (com a espessura, na chapa e na madeira)
// com o custo atual (c), a escolha que a pessoa já fez continua: a matéria-prima do item de mesma descrição (a foto da
// excluída está em c.guardados) e, sem ela, o preço digitado à mão
function oclItens(r,c){
  var antes=(c&&c.itens||[]).filter(function(i){return i.origem==='ocl'});
  return r.grupos.map(function(g){
    // chapa e madeira casam pelo nome COM a espessura ("MDF Branco TX · 18 mm"): o MDF de 6 mm não pode cair na chapa de 18
    var nomeSk=g.esp&&g.tipo!=='ferragem'?g.desc:g.nome;
    var velho=antes.find(function(i){return normaliza(i.desc)===normaliza(g.desc)}),vid=velho&&velho.materialId;
    // a escolha antiga vale se a matéria-prima ainda existe ou se tem preço (salvo ou digitado); senão, acha pelo nome
    var mantem=vid&&(matById(vid)||(velho.precoSalvo&&typeof velho.precoSalvo.preco==='number')||Number(velho.precoManual)>0);
    var m=mantem?{id:vid}:achaMaterial(nomeSk)||(g.esp?achaMaterial(g.nome+' '+g.esp+'mm')||achaMaterial(g.nome+' '+g.esp+' mm'):null)||(g.esp?null:achaMaterial(g.nome))||(vid?{id:vid}:null);
    var base={area:Math.round((g.area||0)*1000)/1000,metros:g.metros?Math.round(g.metros*100)/100:0,pecas:g.pecas};
    if(g.amb)base.amb=g.amb;
    var it={desc:g.desc,nomeSk:nomeSk,origem:'ocl',tipo:g.tipo,materialId:m?m.id:null,base:base};
    // o preço digitado à mão continua quando a matéria-prima do item é a mesma (ou quando não há nenhuma)
    if(velho&&velho.precoManual&&(it.materialId||null)===(vid||null))it.precoManual=velho.precoManual;
    return it;
  });
}
// o custo com os itens do OpenCutList trocados por `novos` (c não muda): os itens à mão e a mão de obra são os mesmos,
// e a matéria-prima que continua mantém o preço guardado (cp.guardados)
function custoComItens(c,novos){
  var cp=JSON.parse(JSON.stringify(c));delete cp.guardados;
  cp.itens=cp.itens.filter(function(i){return i.origem!=='ocl'}).concat(JSON.parse(JSON.stringify(novos)));
  cp.guardados=Object.create(null);
  if(c.guardados)Object.keys(c.guardados).forEach(function(k){cp.guardados[k]=c.guardados[k]});
  return custoCalc(cp);
}
function arred3(x){return Math.round(x*1000)/1000}
// itens do OpenCutList de um custo juntados por matéria-prima (ou pela descrição, sem ela); quantidade e total em centavos
// os preços unitários de cada linha ficam em `precos` (o do primeiro item é precos[0]); os itens, em `itens`
function oclGrupos(itens){
  var mapa=Object.create(null),ordem=[];
  itens.forEach(function(it){
    if(it.origem!=='ocl')return;
    var k=it.materialId?'mat:'+it.materialId:'desc:'+normaliza(it.desc);
    if(!mapa[k]){mapa[k]={nome:(it.precoSalvo&&it.precoSalvo.nome)||it.desc||'',un:it.un||'',qtd:0,total:0,semPreco:false,precos:[],itens:[]};ordem.push(k)}
    var g=mapa[k],p=Number(it.preco)||0;
    g.qtd+=Number(it.qtd)||0;g.total+=Math.round((Number(it.total)||0)*100);
    if(!(Number(it.preco)>0))g.semPreco=true;
    if(g.precos.indexOf(p)<0)g.precos.push(p);
    g.itens.push(it);
  });
  return {mapa:mapa,ordem:ordem};
}
// preço unitário de referência de uma linha do custo atual: o preço, se os itens dela têm o mesmo; com preços diferentes,
// total ÷ quantidade; sem quantidade, o preço do primeiro item
function precoDaLinha(g){
  if(g.precos.length===1)return g.precos[0];
  return g.qtd>0?g.total/100/g.qtd:g.precos[0];
}
// o que muda no custo se o orçamento for trocado pelos itens `novos` (não altera c). Em centavos, porQtd + porPreco = diferença:
// item que existe dos dois lados: parte por quantidade = quantidade nova × preço antes − total antes, e o resto é por preço;
// item que entra ou sai: tudo por quantidade.
function custoComparaImporta(c,novos){
  var d=custoComItens(c,novos),A=oclGrupos(c.itens),D=oclGrupos(d.itens),
    r={antes:c.total,depois:d.total,diferenca:0,porQtd:0,porPreco:0,entraram:[],sairam:[],mudaram:[],iguais:0,qtdManual:0},
    cQtd=0,cPreco=0,chaves=A.ordem.concat(D.ordem.filter(function(k){return !A.mapa[k]}));
  chaves.forEach(function(k){
    var a=A.mapa[k],b=D.mapa[k],qa=a?a.qtd:0,qb=b?b.qtd:0,ta=a?a.total:0,tb=b?b.total:0,
      L={nome:(b||a).nome,un:(b||a).un,qtdAntes:arred3(qa),qtdDepois:arred3(qb),totalAntes:ta/100,totalDepois:tb/100,semPreco:!!(b&&b.semPreco)};
    if(a&&b){
      // a conta por preço usa o preço unitário de antes, item a item do lado novo (como o custoCalc): preço igual, porPreco 0
      var pa=precoDaLinha(a),ref=0;
      b.itens.forEach(function(it){ref+=Math.round((Number(it.qtd)||0)*pa*100)});
      cQtd+=ref-ta;cPreco+=tb-ref;
      if(Math.round(qa*1000)!==Math.round(qb*1000)||ta!==tb)r.mudaram.push(L);else r.iguais++;
    }else if(b){cQtd+=tb;r.entraram.push(L)}
    else{cQtd-=ta;L.semPreco=false;r.sairam.push(L)}
  });
  r.qtdManual=c.itens.filter(function(i){return i.origem==='ocl'&&i.qtdManual}).length;
  r.diferenca=(Math.round(d.total*100)-Math.round(c.total*100))/100;
  r.porQtd=cQtd/100;r.porPreco=cPreco/100;
  return r;
}
// o que o projeto guarda do custo (salvar e fechar previsto usam a mesma forma). Não altera c.
function custoGuarda(c){
  var guarda={itens:c.itens.map(function(i){var o={desc:i.desc,origem:i.origem,materialId:i.materialId||null,qtd:i.qtd,tipo:i.tipo||null};if(i.base)o.base=i.base;if(i.qtdManual)o.qtdManual=true;if(i.precoManual)o.precoManual=i.precoManual;if(i.nomeSk)o.nomeSk=i.nomeSk;if(i.precoSalvo)o.precoSalvo=i.precoSalvo;return o}),
    perda:c.perda,folga:c.folga,mult:c.mult,total:c.total,atualizadoEm:todayISO(),precosEm:custoPrecosEm(c),arquivo:c.arquivo||null};
  // mão de obra com o valor da hora usado (mudar o padrão da empresa depois não mexe neste projeto); RT do projeto
  if(c.horas)guarda.horas={producao:c.horas.producao||0,montagem:c.horas.montagem||0,valorHora:c.valorHora||0};
  if(c.horas||c.maoObra)guarda.materiais=c.materiais;
  if(c.rt!=null)guarda.rt=c.rt;
  return guarda;
}
// o que a tela manda para fechar o custo previsto, conferido como o servidor (não altera c). Trabalha numa cópia:
// os preços de hoje, sem o precoManual das matérias-primas (o servidor ignora) e com o valor da hora como a pessoa deixou
function custoFecharConta(c){
  var cp=JSON.parse(JSON.stringify(c));delete cp.guardados;
  custoAtualizaPrecos(cp);
  // matéria-prima que existe mas está sem preço hoje entra com a foto de hoje (sem preço: R$ 0,00), não com a antiga
  cp.itens.forEach(function(it){var m=it.materialId?matById(it.materialId):null;if(m){it.precoSalvo=fotoPreco(m,it.materialId);if(cp.guardados)delete cp.guardados[it.materialId]}});
  cp.itens.forEach(function(it){if(it.materialId)delete it.precoManual});
  custoCalc(cp);
  var custo=custoGuarda(cp);
  // valor da hora: o número digitado, ou null (o padrão da empresa, que o servidor usa)
  if(custo.horas)custo.horas.valorHora=cp.horas&&cp.horas.valorHora!=null?Number(cp.horas.valorHora):null;
  return {
    custo:custo,
    visto:{total:cp.total,itens:cp.itens.map(function(it){return {qtd:it.qtd,preco:it.preco}})},
    antes:c.total,depois:cp.total,materiais:cp.materiais,maoObra:cp.maoObra,horasTot:cp.horasTot,valorHora:cp.valorHora,
    semMateria:cp.itens.filter(function(it){return it.origem==='ocl'&&!it.materialId}).length,
    semPreco:custoSemPreco(cp),
    excluidas:cp.itens.filter(function(it){return it.materialId&&!matById(it.materialId)}).map(function(it){return it.desc})
  };
}
// o rascunho está diferente do previsto fechado (prev: o documento do servidor)? Compara em inteiros, sem importar a ordem
// dos itens. Não altera custo. Sem custo (ou sem itens) ou sem prev: false.
function custoDifere(custo,prev){
  if(!custo||!custo.itens||!prev)return false;
  var cp=JSON.parse(JSON.stringify(custo));delete cp.guardados;custoCalc(cp);
  var mo=prev.maoObra||{};
  if(Math.round(cp.horasTot*1000)!==Math.round((Number(mo.horas)||0)*1000))return true;
  if(cp.horasTot>0&&Math.round(cp.valorHora*10000)!==Math.round((Number(mo.valorHora)||0)*10000))return true;
  var chave=function(it){return JSON.stringify([Array.from(String(it.desc==null?'':it.desc)).slice(0,120).join(''),it.materialId||null,Math.round((Number(it.qtd)||0)*1000),Math.round((Number(it.preco)||0)*10000)])};
  var A=cp.itens.map(chave).sort(),B=(prev.itens||[]).map(chave).sort();
  if(A.length!==B.length)return true;
  for(var i=0;i<A.length;i++)if(A[i]!==B[i])return true;
  // com os mesmos itens e horas, o total pode diferir até (itens + 1) centavos: a mesma folga de conferirVisto do servidor
  return Math.abs(Math.round(cp.total*100)-Math.round(Number(prev.total)*100))>cp.itens.length+1;
}
/*@@CUSTO-FIM@@*/
