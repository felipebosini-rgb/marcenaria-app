/* ----- configuração: notas da Receita ----- */
function nfeCfgHTML(){
  return '<h2>Notas de compra pela Receita</h2><div class="banner"><span>Com o certificado A1 da empresa, o servidor busca na Receita as notas emitidas contra o CNPJ da empresa, dá ciência da operação e importa os itens. Consulta no máximo uma vez por hora, como a Receita exige.</span></div>'+
    '<div id="nf-box"><label class="chk"><input type="checkbox" id="nf-lig"> Buscar notas automaticamente</label>'+
    '<div class="two">'+fld('nf-cnpj','CNPJ da empresa','<input id="nf-cnpj" type="text" inputmode="numeric" placeholder="00.000.000/0000-00">')+
    fld('nf-uf','UF','<select id="nf-uf">'+opt('','Escolha')+['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'].map(function(u){return opt(u,u)}).join('')+'</select>')+'</div>'+
    '<div class="two">'+fld('nf-cert','Certificado digital','<select id="nf-cert"><option value="">Cadastre em Certificado digital</option></select>')+
    fld('nf-amb','Ambiente','<select id="nf-amb">'+opt('producao','Produção (notas reais)',true)+opt('homologacao','Homologação (teste)')+'</select>')+'</div>'+
    '<p class="hint" id="nf-st"></p>'+
    '<div class="actions"><button type="button" class="btn" data-action="nfe-agora">Buscar agora</button><span class="sp"></span><button type="button" class="btn primary" data-action="nfe-salvar">Salvar</button></div></div>';
}
function nfePreenche(r){
  if(!$('#nf-box'))return;
  $('#nf-lig').checked=r.ligado;$('#nf-cnpj').value=r.cnpj?fmtDoc(r.cnpj):'';$('#nf-uf').value=r.uf||'';$('#nf-amb').value=r.ambiente||'producao';
  $('#nf-cert').innerHTML='<option value="">'+(r.certificados.length?'Escolha…':'Cadastre em Certificado digital')+'</option>'+r.certificados.map(function(c){return opt(c.id,c.nome+(c.titular?' · '+c.titular:''),c.id===r.certificado)}).join('');
  var st=[];
  if(!r.assinaturaDisponivel)st.push('A parte fiscal não carregou neste computador: atualize o Klistocch (precisa do Node 22.18 ou mais novo).');
  if(r.ultimaRodada)st.push(r.ultimaRodada.erro?'Última consulta falhou: '+r.ultimaRodada.erro:'Última consulta: '+new Date(r.ultimaRodada.em).toLocaleString('pt-BR')+(r.ultimo?' · '+r.ultimo.xMotivo:'')+'.');
  if(r.aguardandoXml)st.push(r.aguardandoXml+' nota(s) aguardando o XML completo da Receita.');
  if(r.proxima&&new Date(r.proxima)>new Date())st.push('Próxima consulta liberada às '+new Date(r.proxima).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})+'.');
  (r.errosCiencia||[]).forEach(function(x){st.push('Ciência recusada ('+x.chave.slice(-8)+'): '+x.erro)});
  $('#nf-st').textContent=st.join(' ');
}
function nfeCarregar(){
  if(!$('#nf-box'))return;
  window.KlNet.api('GET','/api/nfe/config').then(function(r){
    if(r.status===200)return nfePreenche(r.json);
    var b=$('#nf-box');if(b)b.innerHTML='<p class="muted small">'+(r.status===403?'Configure no computador do servidor.':'Não foi possível ler a configuração.')+'</p>';
  },function(){});
}
function nfeSalvar(el){
  el.disabled=true;
  cobrApi('POST','/api/nfe/config',{ligado:$('#nf-lig').checked,cnpj:$('#nf-cnpj').value,uf:$('#nf-uf').value,ambiente:$('#nf-amb').value,certificado:$('#nf-cert').value}).then(function(r){
    el.disabled=false;if(r){nfePreenche(r);toast(r.ligado?'Busca de notas ligada. A primeira consulta sai em instantes.':'Configuração salva.')}
  });
}
