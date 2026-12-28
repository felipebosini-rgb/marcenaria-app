function fiscalCfgHTML(){
  var t=function(id,l,attr,hint){return fld(id,l,'<input id="'+id+'" type="text" '+(attr||'')+'>',hint)};
  return '<h2>Nota fiscal eletrônica (NF-e)</h2><div class="banner"><span>A NF-e do móvel sai por um provedor (Focus NFe ou Nuvem Fiscal), que guarda o certificado A1, assina e fala com a SEFAZ do estado da empresa. As tabelas abaixo (operações com o CFOP, impostos com o CSOSN, NCM e textos) começam com sugestões para marcenaria no Simples Nacional: <b>confirme com o contador</b> antes de usar em produção. '+(naNuvem()?'':'Configure pelo computador do servidor.')+'</span></div>'+
    '<div id="fc-box"><h3>Como a nota é emitida</h3><div class="two">'+fld('fc-prov','Modo de emissão','<select id="fc-prov">'+opt('','Escolha')+opt('focus','Focus NFe (API)')+opt('nuvemfiscal','Nuvem Fiscal (API)')+'</select>')+'<p class="hint" id="fc-prov-d" style="align-self:end"></p></div>'+
    '<div id="fc-focus" hidden><div class="two">'+fld('fc-fo-h','Token de homologação (Focus)','<input id="fc-fo-h" type="password" autocomplete="off">','Painel da Focus → Empresas → sua empresa → Tokens.')+fld('fc-fo-p','Token de produção (Focus)','<input id="fc-fo-p" type="password" autocomplete="off">')+'</div>'+
      '<p class="hint">Na Focus, cadastre a empresa e envie o certificado A1 pelo painel deles. Cada ambiente tem o seu token.</p>'+
      '<div class="two">'+fld('fc-fo-w','Segredo do aviso (opcional)','<input id="fc-fo-w" type="password" autocomplete="off" spellcheck="false"> <button type="button" class="btn sm" data-action="fc-gerar-seg">Gerar segredo</button>','Pelo menos 32 letras e números. Para apagar, digite um traço (-).')+
      '<p class="hint" style="align-self:end">Aviso (webhook): na Focus, crie um gatilho do evento NF-e para <b id="fc-wh-url"></b> com o cabeçalho <b>X-Focus-Webhook</b> igual a este segredo. O aviso só faz o Klistocch consultar a nota na hora; sem ele, a consulta é sozinha a cada minuto. Precisa de endereço público (servidor na nuvem).</p></div></div>'+
    '<div id="fc-nuvem" hidden><div class="two">'+fld('fc-nf-id','Client ID (Nuvem Fiscal)','<input id="fc-nf-id" type="text" autocomplete="off" spellcheck="false">')+fld('fc-nf-sec','Client Secret (Nuvem Fiscal)','<input id="fc-nf-sec" type="password" autocomplete="off">')+'</div>'+
      '<p class="hint">Na Nuvem Fiscal, cadastre a empresa e envie o certificado A1 pelo console deles. Use as credenciais do ambiente escolhido abaixo (sandbox para homologação).</p></div>'+
    '<h3>Empresa emitente</h3><p class="hint" id="fc-emit"></p><div class="card-actions"><button type="button" class="btn sm" data-action="ir-empresa">Editar em Empresa</button></div>'+
    '<h3>Emissão</h3><div class="two">'+fld('fc-amb','Ambiente','<select id="fc-amb">'+opt('2','Homologação (teste, sem valor fiscal)')+opt('1','Produção (notas reais)')+'</select>')+'</div>'+
    '<div class="two">'+t('fc-serie','Série','inputmode="numeric" maxlength="3"')+t('fc-num','Próximo número','inputmode="numeric"','Só mude se já emitia NF-e em outro sistema.')+'</div>'+
    '<h3>NCM por tipo de móvel</h3><div class="two">'+t('fc-ncm-c','NCM cozinha','inputmode="numeric" maxlength="10"')+t('fc-ncm-d','NCM dormitório','inputmode="numeric" maxlength="10"')+'</div>'+
    '<div class="two">'+t('fc-ncm-o','NCM demais móveis','inputmode="numeric" maxlength="10"','O tipo sai do nome do projeto (cozinha, dormitório, quarto, closet…).')+(temSeg('estofaria')?t('fc-ncm-e','NCM estofados','inputmode="numeric" maxlength="10"','Projetos de estofaria. Sugestão: 9401.61.00 (armação de madeira). Confirme com o contador.'):'<span></span>')+'</div>'+
    '<h3>Simples Nacional em 2027 (reforma tributária)</h3><p class="hint">De 01/01/2027 o PIS e a COFINS acabam, mas o provedor ainda pede o código deles em cada item. O 49 deixa de ir sozinho: o contador diz qual código usar. Vale o código próprio da operação (aba PIS/COFINS de cada pasta) e, sem ele, o padrão abaixo. Sem nenhum dos dois, a nota de 2027 não sai.</p>'+
    '<div class="two">'+fld('fc-pc27','CST do PIS/COFINS em 2027 (padrão das operações)','<select id="fc-pc27"></select>','Em branco: cada operação precisa do código próprio.')+'<span></span></div>'+
    '<div class="fc-s27"><b>Nota do Simples em 2027: liberação</b><p class="hint">Em produção, a nota do Simples de 2027 fica bloqueada até o provedor receber os campos novos do Simples (NT 2026.005). Em homologação ela sai, com aviso. Só libere a produção com a orientação do contador: a nota pode ser rejeitada ou sair sem o crédito de IBS e CBS que o cliente espera.</p>'+
      '<label class="chk"><input type="checkbox" id="fc-s27-lib"> Liberar a nota do Simples de 2027 em produção</label>'+
      fld('fc-s27-just','Justificativa (10 a 500 letras)','<textarea id="fc-s27-just" rows="2" maxlength="500"></textarea>','Por que emitir assim: orientação do contador, teste aceito pela SEFAZ. Fica guardada com cada nota emitida.')+'<p class="hint" id="fc-s27-st"></p></div>'+
    '<h3>Operações fiscais e impostos (ficha por operação)</h3><p class="hint">Cada operação é uma pasta com a natureza que vai na nota, três CFOP e as suas regras de impostos. O Klistocch escolhe o CFOP pelo cadastro do cliente: <b>no mesmo estado da empresa</b> usa o "dentro do estado" (5101); <b>em outro estado com inscrição estadual</b> usa o "contribuinte" (6101); <b>em outro estado sem IE ou isento</b> usa o "não contribuinte" (6107). A operação padrão vale quando a nota não escolhe outra (crie, por exemplo, "Venda com montagem" se o contador pedir).</p>'+
    '<p class="hint">Cada regra diz o CSOSN do ICMS e o CST do PIS/COFINS de um grupo de vendas, de uma data até outra (fim em branco = sem fim). Em cada nota vale a regra <b>mais específica</b> que esteja em vigor no dia: a da própria operação, depois a da UF do cliente, depois a do tipo de cliente; entre iguais, a de início mais recente. As <b>herdadas</b> (de antes da ficha por operação) valem para todas as operações. Duas regras para as mesmas vendas com datas que se cruzam não são aceitas: para mudar uma regra, ponha a data de fim na antiga e comece a nova no dia seguinte.<br>No Simples o ICMS, o PIS e a COFINS não aparecem na nota com valor: estão no DAS. <b>CSOSN 102</b> é o padrão; o <b>101</b> deixa o cliente que revende aproveitar o crédito de ICMS (informe a alíquota que o contador passar; ela sai com o texto obrigatório na nota); 103, 300 e 400 só se o contador pedir. Não há IPI na nota (NCM 9403 tem IPI zero) nem DIFAL (o Simples está dispensado, STF ADI 5464). O sinal de cada pasta (verde, amarelo, vermelho) confere o que está salvo: com vermelho a nota daquela operação não sai.</p>'+
    '<div id="fc-pastas"></div><div class="card-actions"><button type="button" class="btn sm" data-action="fc-op-add">+ Operação</button></div><div id="fc-herd"></div><p class="hint" id="fc-lin-st"></p>'+
    fld('fc-inf','Informações complementares','<textarea id="fc-inf" rows="2" maxlength="2000"></textarea>','Texto do Simples Nacional que vai em toda nota.')+
    '<h3>Responsável técnico (opcional)</h3><div class="two">'+t('fc-rt-cnpj','CNPJ','inputmode="numeric"')+t('fc-rt-cont','Contato','maxlength="60"')+'</div>'+
    '<div class="two">'+t('fc-rt-mail','E-mail','inputmode="email" maxlength="60"')+t('fc-rt-fone','Telefone','inputmode="tel"')+'</div>'+
    '<p class="hint" id="fc-st"></p><div id="fc-pul"></div>'+
    '<div class="actions"><button type="button" class="btn" data-action="fiscal-testar">Testar conexão</button><span class="sp"></span><button type="button" class="btn primary" data-action="fiscal-salvar">Salvar nota fiscal</button></div></div>';
}
function fiscalModo(){
  var p=$('#fc-prov');if(!p)return;var m=p.value,M=(S.fcModos||{})[m];
  $('#fc-focus').hidden=m!=='focus';$('#fc-nuvem').hidden=m!=='nuvemfiscal';
  $('#fc-prov-d').textContent=M?M.descricao:'Escolha como as notas saem. O mais simples é um provedor (Focus NFe ou Nuvem Fiscal).';
}
function fiscalPreenche(r){
  if(!$('#fc-box'))return;
  S.fcModos=r.modos||{};
  var pv=$('#fc-prov');if(pv){pv.value=r.provedor||'';pv.onchange=fiscalModo}
  var ap=r.api||{},fo=ap.focus||{},nf=ap.nuvemfiscal||{},g=function(id,tem){var e=$(id);if(e){e.value='';e.placeholder=tem?'•••••• guardado (deixe em branco para manter)':''}};
  g('#fc-fo-h',fo.temHomologacao);g('#fc-fo-p',fo.temProducao);g('#fc-nf-sec',nf.temSegredo);g('#fc-fo-w',fo.temWebhook);if($('#fc-fo-w'))$('#fc-fo-w').type='password';if($('#fc-nf-id'))$('#fc-nf-id').value=nf.clientId||'';
  var wu=$('#fc-wh-url');if(wu)wu.textContent=location.origin+'/webhooks/focus';
  S.fcS27=r.simples2027||null;S.fcListas=r.listas||{};S.fcFichas=r.fichas||{};S.fcOps=(r.operacoes||[]).map(function(o){return Object.assign({},o)});S.fcLinhas=(r.linhas||[]).map(function(l){return Object.assign({},l)});fcDesenha();
  fiscalModo();
  var e=r.emitente||{},en=e.endereco||{},pd=r.padroes||{},rt=r.responsavelTecnico||{},v=function(id,x){var el=$('#'+id);if(el)el.value=x==null?'':x};
  var fe=$('#fc-emit');if(fe)fe.textContent=e.razaoSocial?e.razaoSocial+' · CNPJ '+fmtDoc(e.cnpj||'')+' · IE '+(e.ie||'—')+' · '+[en.logradouro,en.numero].filter(Boolean).join(', ')+(en.municipio?' · '+en.municipio+'/'+(en.uf||''):''):'Os dados da empresa que vão na nota (razão social, CNPJ, IE e endereço) ficam em Configurações → Empresa, no alto desta página. Ainda não foram preenchidos.';
  v('fc-amb',String(r.ambiente||2));v('fc-serie',r.serie);v('fc-num',r.proximoSeguro||r.proximoNumero);
  v('fc-ncm-c',(pd.ncm||{}).cozinha);v('fc-ncm-d',(pd.ncm||{}).dormitorio);v('fc-ncm-o',(pd.ncm||{}).outros);v('fc-ncm-e',(pd.ncm||{}).estofado);v('fc-inf',r.informacoesComplementares);
  var p27=$('#fc-pc27');if(p27){p27.innerHTML=fcPis27Lista('Em branco (sem padrão)').map(function(x){return opt(x[0],x[1])}).join('');p27.value=r.pisCofinsCst2027||''}
  var lib=r.simples2027Liberacao,cb=$('#fc-s27-lib');if(cb)cb.checked=!!(lib&&lib.liberar);v('fc-s27-just',lib?lib.justificativa:'');
  var s27=$('#fc-s27-st');if(s27)s27.textContent=lib&&lib.liberar?'Liberada por '+(lib.por||'?')+(lib.em?' em '+fmtDate(String(lib.em).slice(0,10)):'')+'.':(r.simples2027&&r.simples2027.focusTemCampos?'O provedor já recebe os campos novos: não há bloqueio.':'Sem liberação: em produção a nota de 2027 não sai.');
  v('fc-rt-cnpj',rt.cnpj?fmtDoc(rt.cnpj):'');v('fc-rt-cont',rt.contato);v('fc-rt-mail',rt.email);v('fc-rt-fone',rt.fone);
  var st=[];
  if(!r.disponivel)st.push('A parte fiscal não carregou neste computador: atualize o Klistocch.');
  if(r.ambiente===2)st.push('Em homologação as notas não têm valor fiscal. Passe para produção quando o contador liberar e os testes derem certo.');
  $('#fc-st').textContent=st.join(' ');
  var pul=r.pulados||[];
  $('#fc-pul').innerHTML=pul.length?'<div class="banner warn" style="display:block"><b>Números sem nota:</b> '+pul.join(', ')+'. Inutilize na SEFAZ para não ficar buraco na numeração.'+
    fld('fc-inut-j','Motivo (mínimo 15 letras)','<input id="fc-inut-j" type="text" maxlength="255" value="Numeracao nao utilizada por rejeicao da nota">')+
    '<button type="button" class="btn sm" data-action="fiscal-inutilizar" data-de="'+pul[0]+'" data-ate="'+pul[0]+'">Inutilizar nº '+pul[0]+'</button></div>':'';
}
function fiscalCarregar(){
  if(!$('#fc-box'))return;
  window.KlNet.api('GET','/api/fiscal/config').then(function(r){
    if(r.status===200)return fiscalPreenche(r.json);
    var b=$('#fc-box');if(b)b.innerHTML='<p class="muted small">'+((r.json&&r.json.mensagem)||'Não foi possível ler a configuração da nota fiscal.')+'</p>';
  },function(){});
}
function fiscalDados(){
  var g=function(id){var el=$('#'+id);return el?el.value.trim():''},d=function(id){return g(id).replace(/\D/g,'')};
  var dn=function(id){return g(id).toUpperCase().replace(/[^0-9A-Z]/g,'')};
  // os dados do emitente vêm do cadastro da empresa (empresaDados), não desta seção
  return {ambiente:Number(g('fc-amb')||2),serie:Number(g('fc-serie')||1),proximoNumero:Number(g('fc-num')||1),
    padroes:{ncm:{cozinha:d('fc-ncm-c'),dormitorio:d('fc-ncm-d'),outros:d('fc-ncm-o'),estofado:$('#fc-ncm-e')?d('fc-ncm-e'):undefined}},operacoes:fcLe().ops,linhas:S.fcLinhas,
    pisCofinsCst2027:g('fc-pc27'),simples2027Liberacao:$('#fc-s27-lib')&&$('#fc-s27-lib').checked?{liberar:true,justificativa:g('fc-s27-just')}:null,
    informacoesComplementares:g('fc-inf'),responsavelTecnico:{cnpj:dn('fc-rt-cnpj'),contato:g('fc-rt-cont'),email:g('fc-rt-mail'),fone:d('fc-rt-fone')},
    provedor:g('fc-prov'),api:{focus:{tokenHomologacao:g('fc-fo-h'),tokenProducao:g('fc-fo-p'),webhookSegredo:g('fc-fo-w')},nuvemfiscal:{clientId:g('fc-nf-id'),clientSecret:g('fc-nf-sec')}}};
}
// ficha por operação (F5, como no SGPC): cada operação é uma pasta com as suas regras; as herdadas (operacaoId '*', de antes)
// valem para todas. Estado em S.fcOps / S.fcLinhas; S.fcFichas = sinal e "o que falta" do que está SALVO (servidor,
// fiscal-regras.checklistOperacao). fcLe lê a tela antes de mexer; fcDesenha redesenha.
var FC_SINAL={verde:'pronta para emitir',amarelo:'emite, mas confira',vermelho:'não emite'};
function fcHerdada(l){return !l.operacaoId||l.operacaoId==='*'}
// id novo: hora + contador da página (nunca repete no mesmo milissegundo, como em Duplicar e Copiar todas) + sorteio
var FC_SEQ=0;
function fcNovoId(p){FC_SEQ++;return p+Date.now().toString(36)+'_'+FC_SEQ.toString(36)+Math.floor(Math.random()*46656).toString(36)}
function fcVig(l){return (l.inicio?fmtDate(l.inicio):'?')+(l.fim?' até '+fmtDate(l.fim):' sem fim')}
function fcResumoRegra(l){var Li=S.fcListas||{},de=Li.destinos||{};return (l.nome||'Regra sem nome')+' · CSOSN '+l.csosn+(l.csosn==='101'&&l.creditoAliq!=null?' (crédito '+String(l.creditoAliq).replace('.',',')+'%)':'')+' · PIS/COFINS '+(l.pisCofinsCst||'49')+' · '+(l.uf==='*'?'qualquer UF':l.uf)+' · '+String(de[l.destino]||l.destino).toLowerCase()+' · '+fcVig(l)}
function fcSel(c,id,lista,v){return '<select class="'+c+'" id="'+id+'">'+lista.map(function(x){return opt(x[0],x[1],String(v==null?'':v)===String(x[0]))}).join('')+'</select>'}
var PC27_DESC={'04':'Monofásica, revenda a alíquota zero','05':'Substituição tributária','06':'Alíquota zero','07':'Isenta','08':'Sem incidência','09':'Com suspensão','49':'Outras saídas','99':'Outras operações'};
function fcPis27Lista(vazio){var cs=(S.fcS27&&S.fcS27.csts)||Object.keys(PC27_DESC);return [['',vazio]].concat(cs.map(function(k){return [k,k+' · '+(PC27_DESC[k]||'')]}))}
function fcPisLista(){var pc=(S.fcListas||{}).pisCofins||{};return [['','Em branco (a nota usa 49)']].concat(Object.keys(pc).map(function(k){return [k,k+' · '+pc[k]]}))}
function fcRegraHTML(l,comPis){
  var Li=S.fcListas||{},cs=Li.csosn||{},de=Li.destinos||{},ufs=Li.ufs||[],k=esc(l.id),q='fc-r-'+k;
  return '<div class="fc-regra" data-lid="'+k+'">'+
    fld(q+'-n','Nome da regra','<input class="fc-l-nome" id="'+q+'-n" type="text" maxlength="60" value="'+esc(l.nome||'')+'">')+
    fld(q+'-uf','UF do cliente',fcSel('fc-l-uf',q+'-uf',[['*','Qualquer UF']].concat(ufs.map(function(u){return [u,u]})),l.uf).replace('<select','<select'+(fcHerdada(l)?' disabled':'')))+
    fld(q+'-de','Cliente',fcSel('fc-l-dest',q+'-de',Object.keys(de).map(function(x){return [x,de[x]]}),l.destino).replace('<select','<select'+(fcHerdada(l)?' disabled':'')),fcHerdada(l)?'Regra geral: UF e cliente não mudam. Para outras vendas, crie a regra dentro de uma pasta.':'')+
    fld(q+'-i','Início','<input class="fc-l-ini" id="'+q+'-i" type="date" value="'+esc(l.inicio||'')+'">')+
    fld(q+'-f','Fim (em branco = sem fim)','<input class="fc-l-fim" id="'+q+'-f" type="date" value="'+esc(l.fim||'')+'">')+
    fld(q+'-cs','CSOSN do ICMS',fcSel('fc-l-csosn',q+'-cs',Object.keys(cs).map(function(x){return [x,x+' · '+cs[x]]}),l.csosn))+
    fld(q+'-cr','Crédito do 101 (%)','<input class="fc-l-cred" id="'+q+'-cr" type="number" min="0" max="100" step="0.01" inputmode="decimal" value="'+esc(l.creditoAliq==null?'':l.creditoAliq)+'"'+(l.csosn==='101'?'':' disabled')+'>','Só no CSOSN 101: a alíquota que o contador passar.')+
    (comPis?fld(q+'-pc','PIS/COFINS',fcSel('fc-l-pis',q+'-pc',fcPisLista(),l.pisCofinsCst)):'')+
    '<div class="fc-regra-a"><button type="button" class="btn sm" data-action="fc-lin-del" data-lid="'+k+'">Tirar a regra</button></div></div>';
}
function fcDesenha(){
  var box=$('#fc-pastas'),hb=$('#fc-herd');if(!box)return;
  var F=S.fcFichas||{},abas=S.fcAbas||(S.fcAbas={}),herd=S.fcLinhas.filter(fcHerdada);
  if(!S.fcAbertas){S.fcAbertas={};var pd=S.fcOps.find(function(o){return o.padrao})||S.fcOps[0];if(pd)S.fcAbertas[pd.id]=1}
  var li=function(arr,cls){return (arr||[]).map(function(x){return '<li class="'+cls+'">'+esc(x)+'</li>'}).join('')};
  box.innerHTML=S.fcOps.map(function(o,i){
    var k=esc(o.id),q='fc-o-'+i,pr=S.fcLinhas.filter(function(l){return l.operacaoId===o.id}),fi=F[o.id],aba=abas[o.id]||'icms',sn=fi?fi.sinal:'';
    var inp=function(c,id,lab,v,a,hint){return fld(id,lab,'<input class="'+c+'" id="'+id+'" type="text" value="'+esc(v==null?'':v)+'" '+(a||'')+'>',hint)};
    var chk='<div class="fc-chk'+(sn?' s-'+sn:'')+'"><b>O que falta para emitir</b>'+(fi?' <span class="small">('+FC_SINAL[sn]+'; confere o que está salvo)</span><ul>'+(fi.faltas.length||fi.avisos.length?li(fi.faltas,'fc-falta')+li(fi.avisos,'fc-aviso'):'<li>Nada: esta operação tem tudo para emitir.</li>')+li(fi.info,'fc-info')+'</ul>':'<ul><li>Operação nova: salve para conferir.</li></ul>')+'</div>';
    var tab=function(id,t){return '<button type="button" class="chip" role="tab" data-action="fc-aba" data-op="'+k+'" data-aba="'+id+'" aria-pressed="'+(aba===id)+'">'+t+'</button>'};
    var icms='<div class="fc-aba" data-aba="icms"'+(aba==='icms'?'':' hidden')+'>'+(pr.length?pr.map(function(l){return fcRegraHTML(l,false)}).join(''):'<p class="hint">Nenhuma regra própria nesta operação'+(herd.length?(o.padrao?': valem as herdadas abaixo.':'. Esta operação usa as regras gerais; confira se valem para ela e copie para a pasta.'):'. Sem regra a nota não sai.')+'</p>')+
      '<div class="card-actions"><button type="button" class="btn sm" data-action="fc-lin-add" data-op="'+k+'">+ Nova regra</button></div></div>';
    var pis='<div class="fc-aba" data-aba="pis"'+(aba==='pis'?'':' hidden')+'>'+(pr.length?pr.map(function(l){var id='fc-r-'+esc(l.id)+'-pc';return '<div class="fc-pis" data-lid="'+esc(l.id)+'">'+fld(id,esc(l.nome||'Regra sem nome')+' · '+esc(fcVig(l)),fcSel('fc-l-pis',id,fcPisLista(),l.pisCofinsCst))+'</div>'}).join(''):'<p class="hint">Crie a regra na aba ICMS; o CST do PIS/COFINS fica na mesma regra.</p>')+
      '<p class="hint">No Simples o PIS e a COFINS estão no DAS: na nota vai só o CST, com base, alíquota e valor zerados. <b>49</b> (outras saídas) é o padrão; 99, 07 e 08 só se o contador pedir. Em branco, a nota usa 49. <b>Vale até 31/12/2026.</b></p>'+
      '<h4 style="margin:12px 0 4px">A partir de 2027</h4><div class="two">'+fld(q+'-p27','Código próprio desta operação em 2027',fcSel('fc-o-p27',q+'-p27',fcPis27Lista('Em branco (vale o padrão de 2027)'),o.pisCofinsCst2027))+inp('fc-o-p27f',q+'-p27f','De onde veio o código',o.pisCofinsCst2027Fonte,'maxlength="300" placeholder="Ex.: orientação do contador em 10/12/2026"','Obrigatório com o código (5 a 300 letras).')+'</div>'+
      '<div class="two">'+fld(q+'-p27i','Vale a partir de (opcional)','<input class="fc-o-p27i" id="'+q+'-p27i" type="date" value="'+esc(o.pisCofinsCst2027Inicio||'')+'">','Antes desta data vale o padrão de 2027.')+'<span></span></div></div>';
    var ibs='<div class="fc-aba" data-aba="ibs"'+(aba==='ibs'?'':' hidden')+'><p class="hint">IBS e CBS (reforma tributária): a empresa do Simples Nacional <b>não informa</b> IBS e CBS na nota em 2026. A partir de <b>2027</b> o IBS e a CBS do Simples entram na nota pelos campos novos da NT 2026.005, que o provedor ainda não recebe: até lá a nota do Simples de 2027 em produção fica bloqueada (veja "Simples Nacional em 2027", mais abaixo). Nada a preencher aqui agora.</p></div>';
    var hd=herd.length?'<div class="fc-herdadas"><b>Regras herdadas</b><div class="hint">Valem para esta e para todas as operações. Copie para deixar a regra dentro desta pasta (a cópia passa a valer aqui, mais específica que a herdada).</div><ul>'+
      herd.map(function(l){return '<li><span>'+esc(fcResumoRegra(l))+'</span> <button type="button" class="btn sm" data-action="fc-copiar" data-op="'+k+'" data-lid="'+esc(l.id)+'">Copiar para esta operação</button></li>'}).join('')+'</ul>'+
      '<button type="button" class="btn sm" data-action="fc-copiar-todas" data-op="'+k+'">Copiar todas</button></div>':'';
    var ac='<div class="actions">'+(o.padrao?'<span class="badge ok">Operação padrão</span>':'<button type="button" class="btn sm" data-action="fc-op-pad" data-op="'+k+'">Marcar como padrão</button>')+
      '<button type="button" class="btn sm" data-action="fc-op-dup" data-op="'+k+'">Duplicar operação</button>'+(S.fcOps.length>1&&!pr.length?'<button type="button" class="btn sm" data-action="fc-op-del" data-op="'+k+'">Remover operação</button>':'')+'</div>'+
      (S.fcOps.length>1&&pr.length?'<p class="hint">Para remover esta operação, tire antes as regras dela.</p>':'');
    return '<details class="fc-pasta" data-op="'+k+'"'+(S.fcAbertas[o.id]?' open':'')+'><summary><span class="fc-sinal'+(sn?' s-'+sn:'')+'" title="'+esc(sn?FC_SINAL[sn]:'não conferida')+'"></span><b>'+esc(o.nome||'Operação sem nome')+'</b> <span class="small muted">CFOP '+esc([o.cfopInterna,o.cfopContribuinte,o.cfopNaoContribuinte].join(' / '))+'</span>'+(o.padrao?' <span class="badge ok">padrão</span>':'')+(sn?' <span class="badge '+(sn==='verde'?'ok':sn==='amarelo'?'warn':'bad')+'">'+FC_SINAL[sn]+'</span>':'')+'</summary><div class="fc-pasta-c">'+
      '<div class="two">'+inp('fc-o-nome',q+'-n','Nome',o.nome,'maxlength="60"')+inp('fc-o-nat',q+'-nat','Natureza da operação (na nota)',o.naturezaOperacao,'maxlength="60"')+'</div>'+
      '<div class="fc-cfops">'+inp('fc-o-c5',q+'-c5','Dentro do estado',o.cfopInterna,'inputmode="numeric" maxlength="4"')+inp('fc-o-c6',q+'-c6','Outra UF, contribuinte',o.cfopContribuinte,'inputmode="numeric" maxlength="4"')+inp('fc-o-c7',q+'-c7','Outra UF, não contribuinte',o.cfopNaoContribuinte,'inputmode="numeric" maxlength="4"')+'</div>'+
      fld(q+'-obs','Observação','<textarea class="fc-o-obs" id="'+q+'-obs" rows="2" maxlength="500">'+esc(o.observacao||'')+'</textarea>','Para o escritório e o contador (até 500 letras); não vai na nota.')+
      chk+'<div class="chips fc-abas" role="tablist">'+tab('icms','ICMS')+tab('pis','PIS/COFINS')+tab('ibs','IBS/CBS')+'</div>'+icms+pis+ibs+hd+ac+'</div></details>';
  }).join('');
  if(hb)hb.innerHTML=herd.length?'<h4 style="margin:14px 0 6px">Regras herdadas (de antes da ficha por operação)</h4><p class="hint">Valem para todas as operações. Dá para mudar a vigência ou tirar; regra nova nasce dentro de uma pasta.</p>'+herd.map(function(l){return fcRegraHTML(l,true)}).join(''):'';
  var st=$('#fc-lin-st');if(st)st.textContent=S.fcLinhas.length?'':'Sem nenhuma regra a nota não pode ser emitida.';
}
function fcLe(){
  var box=$('#fc-pastas'),raiz=$('#fc-box');if(!box||!raiz)return {ops:S.fcOps||[],linhas:S.fcLinhas||[]};
  var ab={};Array.prototype.forEach.call(box.querySelectorAll('details.fc-pasta'),function(d){if(d.open)ab[d.dataset.op]=1});S.fcAbertas=ab;
  var val=function(r,c,old){var e=r.querySelector('.'+c);return e?e.value.trim():old};
  S.fcOps=S.fcOps.map(function(o){var d=box.querySelector('details.fc-pasta[data-op="'+o.id+'"]');if(!d)return o;
    return Object.assign({},o,{nome:val(d,'fc-o-nome',o.nome),naturezaOperacao:val(d,'fc-o-nat',o.naturezaOperacao),cfopInterna:val(d,'fc-o-c5',o.cfopInterna).replace(/\D/g,''),cfopContribuinte:val(d,'fc-o-c6',o.cfopContribuinte).replace(/\D/g,''),cfopNaoContribuinte:val(d,'fc-o-c7',o.cfopNaoContribuinte).replace(/\D/g,''),observacao:val(d,'fc-o-obs',o.observacao||''),
      pisCofinsCst2027:val(d,'fc-o-p27',o.pisCofinsCst2027||''),pisCofinsCst2027Fonte:val(d,'fc-o-p27f',o.pisCofinsCst2027Fonte||''),pisCofinsCst2027Inicio:val(d,'fc-o-p27i',o.pisCofinsCst2027Inicio||'')})});
  S.fcLinhas=S.fcLinhas.map(function(l){
    var els=raiz.querySelectorAll('.fc-regra[data-lid="'+l.id+'"],.fc-pis[data-lid="'+l.id+'"]');
    var g=function(c,old){for(var i=0;i<els.length;i++){var e=els[i].querySelector('.'+c);if(e)return e.value.trim()}return old};
    var cs=g('fc-l-csosn',l.csosn),cr=g('fc-l-cred',null);
    return Object.assign({},l,{nome:g('fc-l-nome',l.nome),uf:g('fc-l-uf',l.uf)||'*',destino:g('fc-l-dest',l.destino)||'*',inicio:g('fc-l-ini',l.inicio),fim:g('fc-l-fim',l.fim),csosn:cs,creditoAliq:cs==='101'?(cr==null?l.creditoAliq:num(cr)):null,pisCofinsCst:g('fc-l-pis',l.pisCofinsCst)});
  });
  return {ops:S.fcOps,linhas:S.fcLinhas};
}
// botões da ficha: duplicar copia as regras próprias (ids novos); copiar uma herdada cria a regra própria igual, nesta pasta
function fcAcao(a,el){
  fcLe();
  var op=el.dataset.op,lid=el.dataset.lid,o=S.fcOps.find(function(x){return x.id===op}),proprias=function(id){return S.fcLinhas.filter(function(l){return l.operacaoId===id})};
  if(a==='fc-op-add'){var nid=fcNovoId('op');S.fcOps.push({id:nid,nome:'',naturezaOperacao:'',cfopInterna:'5101',cfopContribuinte:'6101',cfopNaoContribuinte:'6107',padrao:!S.fcOps.length,observacao:''});S.fcAbertas[nid]=1}
  else if(a==='fc-op-del'){if(!o)return;if(proprias(op).length){toast('Tire antes as regras desta operação.',true);return}S.fcOps=S.fcOps.filter(function(x){return x!==o});if(S.fcOps.length&&!S.fcOps.some(function(x){return x.padrao}))S.fcOps[0].padrao=true}
  else if(a==='fc-op-pad'){S.fcOps.forEach(function(x){x.padrao=x.id===op})}
  else if(a==='fc-op-dup'){if(!o)return;var did=fcNovoId('op');S.fcOps.push(Object.assign({},o,{id:did,nome:((o.nome||'Operação')+' (cópia)').slice(0,60),padrao:false}));
    proprias(op).forEach(function(l){S.fcLinhas.push(Object.assign({},l,{id:fcNovoId('l'),operacaoId:did}))});S.fcAbertas[did]=1;toast('Operação duplicada com as regras dela. Mude o nome e os CFOP e salve.')}
  else if(a==='fc-lin-add'){S.fcLinhas.push({id:fcNovoId('l'),nome:'',operacaoId:op,uf:'*',destino:'*',inicio:todayISO(),fim:'',csosn:'102',creditoAliq:null,pisCofinsCst:'49'});S.fcAbas[op]='icms';S.fcAbertas[op]=1}
  else if(a==='fc-lin-del'){S.fcLinhas=S.fcLinhas.filter(function(l){return l.id!==lid})}
  else if(a==='fc-copiar'||a==='fc-copiar-todas'){
    var hs=S.fcLinhas.filter(function(l){return fcHerdada(l)&&(a==='fc-copiar-todas'||l.id===lid)});
    hs.forEach(function(l){S.fcLinhas.push(Object.assign({},l,{id:fcNovoId('l'),operacaoId:op}))});S.fcAbas[op]='icms';S.fcAbertas[op]=1;
    toast(hs.length===1?'Regra copiada para esta operação. Salve para valer.':hs.length+' regras copiadas para esta operação. Salve para valer.');
  }
  fcDesenha();
}
function fcAba(el){
  var d=el.closest('details.fc-pasta');if(!d)return;var aba=el.dataset.aba;(S.fcAbas||(S.fcAbas={}))[el.dataset.op]=aba;
  Array.prototype.forEach.call(d.querySelectorAll('.fc-aba'),function(p){p.hidden=p.dataset.aba!==aba});
  Array.prototype.forEach.call(d.querySelectorAll('.fc-abas .chip'),function(b){b.setAttribute('aria-pressed',String(b.dataset.aba===aba))});
}
function fiscalSalvar(el,testar){
  el.disabled=true;
  nfApi('POST','/api/fiscal/config',fiscalDados()).then(function(r){
    if(!r){el.disabled=false;return}
    fiscalPreenche(r);
    if(!testar){el.disabled=false;toast('Nota fiscal salva.');return}
    return nfApi('POST','/api/fiscal/status',{}).then(function(s){el.disabled=false;if(!s)return;
      if(s.provedor)toast(s.emOperacao?'Provedor respondeu: '+(s.xMotivo||'credenciais aceitas')+' ('+(s.ambiente===2?'homologação':'produção')+').':'Provedor: '+(s.xMotivo||'não aceitou as credenciais'),true);
      else toast(s.xMotivo||'Escolha o provedor da nota.',true)});
  });
}
function fiscalInutilizar(el){
  el.disabled=true;
  nfApi('POST','/api/fiscal/inutilizar',{de:Number(el.dataset.de),ate:Number(el.dataset.ate),justificativa:($('#fc-inut-j')||{}).value||''}).then(function(r){el.disabled=false;if(r){toast('Número '+r.de+' inutilizado (protocolo '+r.protocolo+').');fiscalPreenche(r.config)}});
}
