// ---------- cadastro da empresa (Configurações → Empresa) ----------
// identificação fiscal (vai na NF-e) + contato e marca. Regime: só Simples Nacional. As cores da tela não mudam.
var UFS=['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'];
function empresaCfgHTML(){
  var t=function(id,l,attr,hint){return fld(id,l,'<input id="'+id+'" type="text" '+(attr||'')+'>',hint)};
  return '<h2>Empresa</h2><div class="banner"><span>Dados da empresa: aparecem na tela, nas mensagens e na nota fiscal. Regime tributário: Simples Nacional. '+(naNuvem()?'Só um administrador muda.':'Configure pelo computador do servidor.')+'</span></div>'+
    '<div id="emp-box"><h3>Segmento</h3>'+
    fld('emp-seg','O que a empresa faz','<select id="emp-seg">'+opt('marcenaria','Marcenaria (móveis planejados e sob medida)')+opt('estofaria','Estofaria (sofás, poltronas e estofados)')+opt('ambos','Os dois: marcenaria e estofaria')+'</select>',
      'Define o que o sistema mostra e usa: textos, sugestões de material, NCM padrão da nota e o jeito da atendente do WhatsApp. Com os dois, cada projeto diz de qual segmento é.')+
    '<h3>Marca</h3><div class="emp-logo"><div class="logo" id="emp-prev">'+LOGO_PADRAO+'</div>'+
    '<div>'+fld('emp-arq','Logo (PNG, JPG ou WebP, até 1 MB)','<input id="emp-arq" type="file" accept="image/png,image/jpeg,image/webp">','Fundo branco ou transparente fica melhor. Aparece no alto do menu, no lugar da logo do Marceneiro.App.')+
    '<div class="card-actions"><button type="button" class="btn sm" data-action="emp-logo-enviar">Enviar logo</button><button type="button" class="btn sm" data-action="emp-logo-remover" id="emp-logo-rem" hidden>Remover logo</button></div></div></div>'+
    '<div class="two">'+t('emp-nome','Nome na tela e nas mensagens','maxlength="60"','Em branco, usa o nome fantasia.')+t('emp-rodape','Texto do rodapé','maxlength="120"','Em branco: nome · cidade/UF.')+'</div>'+
    '<div class="two">'+t('emp-site','Site','maxlength="200" inputmode="url" placeholder="www.suamarcenaria.com.br"')+t('emp-email','E-mail','maxlength="120" inputmode="email"')+'</div>'+
    '<h3>Dados fiscais</h3><div class="two">'+t('emp-rs','Razão social','maxlength="60"')+t('emp-fan','Nome fantasia','maxlength="60"')+'</div>'+
    '<div class="two">'+t('emp-cnpj','CNPJ','inputmode="numeric" placeholder="00.000.000/0000-00"')+t('emp-ie','Inscrição estadual','','Só números, ou ISENTO.')+'</div>'+
    '<div class="two">'+fld('emp-cep','CEP','<input id="emp-cep" type="text" inputmode="numeric" maxlength="9"> <button type="button" class="btn sm" data-action="buscar-cep" data-px="emp">Buscar CEP</button>')+t('emp-fone','Telefone','inputmode="tel"')+'</div>'+
    '<div class="two">'+t('emp-lgr','Rua','maxlength="60"')+t('emp-nro','Número','maxlength="10"')+'</div>'+
    '<div class="two">'+t('emp-cpl','Complemento','maxlength="60"')+t('emp-bai','Bairro','maxlength="60"')+'</div>'+
    '<div class="two">'+t('emp-mun','Cidade','maxlength="60"')+fld('emp-uf','UF','<select id="emp-uf">'+opt('','Escolha')+UFS.map(function(u){return opt(u,u)}).join('')+'</select>')+'</div>'+
    '<div class="two">'+t('emp-cmun','Código IBGE da cidade','inputmode="numeric" maxlength="7"','7 números. "Buscar CEP" preenche sozinho.')+fld('emp-crt','Regime tributário','<input id="emp-crt" type="text" value="Simples Nacional" disabled>')+'</div>'+
    '<p class="hint" id="emp-st"></p><div class="actions"><span class="sp"></span><button type="button" class="btn primary" data-action="emp-salvar" id="emp-salvar" disabled>Salvar empresa</button></div></div>';
}
function empresaPreenche(r){
  if(!$('#emp-box'))return;
  var e=r.emitente||{},en=e.endereco||{},v=function(id,x){var el=$('#'+id);if(el)el.value=x==null?'':x};
  var sg=Array.isArray(r.segmentos)?r.segmentos:['marcenaria'];v('emp-seg',sg.length>1?'ambos':sg[0]||'marcenaria');
  v('emp-nome',r.nome);v('emp-rodape',r.rodape);v('emp-site',r.site);v('emp-email',r.email);
  v('emp-rs',e.razaoSocial);v('emp-fan',e.fantasia);v('emp-cnpj',e.cnpj?fmtDoc(e.cnpj):'');v('emp-ie',e.ie);
  v('emp-cep',en.cep);v('emp-fone',en.fone);v('emp-lgr',en.logradouro);v('emp-nro',en.numero);v('emp-cpl',en.complemento);v('emp-bai',en.bairro);
  v('emp-mun',en.municipio);v('emp-uf',en.uf||'');v('emp-cmun',en.codMunicipio);
  var pub=r.publico||{},pv=$('#emp-prev');
  if(pv)pv.innerHTML=pub.logo?'<img src="'+esc(pub.logo)+'" alt="Logo atual">':LOGO_PADRAO;
  var rem=$('#emp-logo-rem');if(rem)rem.hidden=!pub.logo;
  var bs=$('#emp-salvar');if(bs)bs.disabled=false; // só salva depois de ler o cadastro (senão gravaria o formulário em branco)
  $('#emp-st').textContent=(!e.razaoSocial||!e.cnpj)?'Preencha razão social e CNPJ: a nota fiscal sai com esses dados.':'';
  marcaAplicar(pub);
}
function empresaCarregar(){
  if(!$('#emp-box'))return;
  window.KlNet.api('GET','/api/empresa').then(function(r){
    if(r.status===200)return empresaPreenche(r.json);
    var b=$('#emp-box');if(b)b.innerHTML='<p class="muted small">'+esc((r.json&&r.json.mensagem)||'Não foi possível ler o cadastro da empresa.')+'</p>';
  },function(){});
}
function empresaDados(){
  var g=function(id){var el=$('#'+id);return el?el.value.trim():''},d=function(id){return g(id).replace(/\D/g,'')};
  // dados fiscais todos em branco: não manda (o emissor preencheria cidade e UF padrão sozinho)
  var semFiscal=!['emp-rs','emp-fan','emp-cnpj','emp-ie','emp-lgr','emp-bai','emp-mun','emp-cep','emp-cmun'].some(g);
  var sg=g('emp-seg');
  return {nome:g('emp-nome'),rodape:g('emp-rodape'),site:g('emp-site'),email:g('emp-email'),
    segmentos:sg==='ambos'?['marcenaria','estofaria']:sg?[sg]:undefined,
    emitente:semFiscal?undefined:{razaoSocial:g('emp-rs'),fantasia:g('emp-fan'),cnpj:g('emp-cnpj').toUpperCase().replace(/[^0-9A-Z]/g,''),ie:g('emp-ie'),crt:1,
      endereco:{logradouro:g('emp-lgr'),numero:g('emp-nro'),complemento:g('emp-cpl'),bairro:g('emp-bai'),codMunicipio:d('emp-cmun'),municipio:g('emp-mun'),uf:g('emp-uf'),cep:d('emp-cep'),fone:d('emp-fone')}}};
}
function empresaSalvar(el){
  el.disabled=true;
  cobrApi('POST','/api/empresa',empresaDados()).then(function(r){el.disabled=false;if(r){empresaPreenche(r);fiscalCarregar();toast('Empresa salva.')}});
}
function empresaLogoEnviar(el){
  var f=$('#emp-arq')&&$('#emp-arq').files&&$('#emp-arq').files[0];
  if(!f){toast('Escolha o arquivo da logo.');return}
  if(!/^image\/(png|jpeg|webp)$/.test(f.type)){toast('A logo precisa ser PNG, JPG ou WebP.');return}
  if(f.size>1024*1024){toast('A logo pode ter até 1 MB. Diminua a imagem e envie de novo.');return}
  el.disabled=true;
  var lr=new FileReader();
  lr.onload=function(){
    cobrApi('POST','/api/empresa/logo',{arquivoB64:String(lr.result).split(',')[1]||''}).then(function(r){el.disabled=false;if(r){$('#emp-arq').value='';empresaPreenche(r);toast('Logo trocada.')}});
  };
  lr.onerror=function(){el.disabled=false;toast('Não consegui ler o arquivo.')};
  lr.readAsDataURL(f);
}
function empresaLogoRemover(el){
  if(!window.confirm('Remover a logo? A tela passa a mostrar o nome da empresa.'))return;
  el.disabled=true;
  cobrApi('DELETE','/api/empresa/logo').then(function(r){el.disabled=false;if(r){empresaPreenche(r);toast('Logo removida.')}});
}
