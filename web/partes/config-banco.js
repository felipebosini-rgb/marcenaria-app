function bancoCfgHTML(){
  var amb=function(id){return '<select id="'+id+'">'+opt('sandbox','Teste (sandbox)')+opt('producao','Produção (boletos reais)')+'</select>'};
  return '<h2>Banco para boletos</h2><div class="banner"><span>'+(naNuvem()?ondeSenhas():'As chaves ficam só neste computador<span id="bk-prot"></span>. Configure pelo computador do servidor.')+'</span></div>'+
    '<div id="bk-box"><div class="two">'+fld('bk-banco','Banco','<select id="bk-banco">'+opt('asaas','Asaas')+opt('sicredi','Sicredi (direto)')+'</select>')+'<div></div></div>'+
    '<div id="bk-asaas"><div class="two">'+fld('bk-a-amb','Ambiente',amb('bk-a-amb'))+fld('bk-a-key','Chave de API do Asaas','<input id="bk-a-key" type="password" autocomplete="off">')+'</div>'+
      '<div class="two">'+fld('bk-a-tok','Token do webhook (opcional)','<input id="bk-a-tok" type="password" autocomplete="off">')+'<div></div></div></div>'+
    '<div id="bk-sicredi" hidden><div class="two">'+fld('bk-s-amb','Ambiente',amb('bk-s-amb'))+fld('bk-s-ben','Código do beneficiário (5 números)','<input id="bk-s-ben" type="text" inputmode="numeric" maxlength="5">')+'</div>'+
      '<div class="two">'+fld('bk-s-coop','Cooperativa (4 números)','<input id="bk-s-coop" type="text" inputmode="numeric" maxlength="4">')+fld('bk-s-posto','Posto (2 números)','<input id="bk-s-posto" type="text" inputmode="numeric" maxlength="2">')+'</div>'+
      '<div class="two">'+fld('bk-s-key','x-api-key (Portal do Desenvolvedor)','<input id="bk-s-key" type="password" autocomplete="off">')+fld('bk-s-cod','Código de acesso (Internet Banking)','<input id="bk-s-cod" type="password" autocomplete="off">')+'</div></div>'+
    '<p class="hint" id="bk-ult"></p>'+
    '<div class="actions"><button type="button" class="btn" data-action="banco-testar">Testar conexão</button><span class="sp"></span><button type="button" class="btn primary" data-action="banco-salvar">Salvar banco</button></div></div>';
}
function bancoMostra(){var b=$('#bk-banco');if(!b)return;$('#bk-asaas').hidden=b.value!=='asaas';$('#bk-sicredi').hidden=b.value!=='sicredi'}
function bancoPreenche(r){
  if(!$('#bk-banco'))return;
  $('#bk-banco').value=r.banco;$('#bk-a-amb').value=r.asaas.ambiente;$('#bk-s-amb').value=r.sicredi.ambiente;
  $('#bk-s-ben').value=r.sicredi.beneficiario;$('#bk-s-coop').value=r.sicredi.cooperativa;$('#bk-s-posto').value=r.sicredi.posto;
  var g=function(id,tem){var e=$(id);e.value='';e.placeholder=tem?'•••••• guardada (deixe em branco para manter)':''};
  g('#bk-a-key',r.asaas.temChave);g('#bk-a-tok',r.asaas.temToken);g('#bk-s-key',r.sicredi.temChave);g('#bk-s-cod',r.sicredi.temCodigo);
  if($('#bk-prot'))$('#bk-prot').textContent=r.senhasProtegidas?', cifradas pela conta do Windows':'';
  var u=r.ultimaVerificacao;
  $('#bk-ult').textContent='O servidor confere os boletos em aberto a cada 3 horas.'+(u?(u.erro?' Última tentativa falhou: '+u.erro:' Última conferência: '+new Date(u.em).toLocaleString('pt-BR')+'.'):'');
  $('#bk-banco').onchange=bancoMostra;bancoMostra();
}
function bancoCarregar(){
  if(!$('#bk-box'))return;
  window.KlNet.api('GET','/api/cobranca/config').then(function(r){
    if(r.status===200)return bancoPreenche(r.json);
    var b=$('#bk-box');if(b)b.innerHTML='<p class="muted small">'+(r.status===403?'Para ver e mudar o banco, abra o sistema no computador do servidor.':'Não foi possível ler a configuração do banco.')+'</p>';
  },function(){});
}
function bancoDados(){
  return {banco:$('#bk-banco').value,
    asaas:{ambiente:$('#bk-a-amb').value,apiKey:$('#bk-a-key').value.trim(),webhookToken:$('#bk-a-tok').value.trim()},
    sicredi:{ambiente:$('#bk-s-amb').value,beneficiario:$('#bk-s-ben').value.trim(),cooperativa:$('#bk-s-coop').value.trim(),posto:$('#bk-s-posto').value.trim(),apiKey:$('#bk-s-key').value.trim(),codigoAcesso:$('#bk-s-cod').value.trim()}};
}
function bancoSalvar(el){
  el.disabled=true;
  cobrApi('POST','/api/cobranca/config',bancoDados()).then(function(r){el.disabled=false;if(r){bancoPreenche(r);toast('Banco salvo.')}});
}
function bancoTestar(el){
  el.disabled=true;
  cobrApi('POST','/api/cobranca/config',bancoDados()).then(function(r){
    if(!r){el.disabled=false;return}
    bancoPreenche(r);
    return cobrApi('POST','/api/cobranca/testar',{}).then(function(t){el.disabled=false;if(t)toast('Conexão com o banco funcionando.')});
  });
}
