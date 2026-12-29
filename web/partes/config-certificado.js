function certCfgHTML(){
  return '<h2>Certificado digital</h2><div class="banner">Usado para buscar as notas de compra na Receita e pelos bancos que exigem certificado A1. '+(naNuvem()?'O arquivo e a senha ficam no servidor da nuvem (a senha cifrada).':'O arquivo e a senha ficam só neste computador.')+' O vencimento é lido do próprio certificado.</div>'+
    '<div class="cfg-box"><div id="cert-lista" class="small muted">Carregando…</div>'+
    '<div class="two" style="margin-top:10px">'+fld('c-nome','Nome do certificado','<input id="c-nome" type="text" placeholder="ex.: sicoob-klistocch">')+
    '<div></div></div>'+
    '<div class="two">'+fld('c-arq','Arquivo (.pfx ou .p12)','<input id="c-arq" type="file" accept=".pfx,.p12">')+
    fld('c-senha','Senha do certificado',senhaInput('c-senha','','off'))+'</div>'+
    '<div class="actions"><span class="sp"></span><button type="button" class="btn primary" data-action="cert-enviar">Guardar certificado</button></div></div>';
}
function certErro(r){
  if(r.status===403)return naNuvem()?'Entre de novo para mexer nos certificados.':'Só é possível mexer nos certificados pelo computador do servidor.';
  return (r.json&&r.json.mensagem)||'Não foi possível concluir com o certificado.';
}
function certCarregar(){
  var box=$('#cert-lista');if(!box)return;
  cobrApi('GET','/api/certificado').then(function(r){
    var el=$('#cert-lista');if(!el||!r)return;
    var L=r.certificados||[];
    if(!L.length){el.innerHTML='Nenhum certificado cadastrado.';return}
    el.innerHTML=L.map(function(c){
      var dias=c.validade?diasEntre(todayISO(),c.validade):null;
      var st=dias==null?'':(dias<0?badge('bad','Vencido'):(dias<60?badge('bad','Vence em '+dias+' dias'):badge('ok','Válido até '+fmtDate(c.validade))));
      return '<div class="pl"><span><b>'+esc(c.nome)+'</b>'+(c.titular?' · '+esc(c.titular):'')+'</span>'+st+'<button class="btn sm" data-action="cert-remover" data-id="'+esc(c.id)+'">Remover</button></div>';
    }).join('');
  });
}
function certEnviar(el){
  senhaOculta(el.closest('.cfg-box'));
  var nome=($('#c-nome').value||'').trim(), senha=$('#c-senha').value||'', val='', f=$('#c-arq').files&&$('#c-arq').files[0];
  if(!nome){toast('Dê um nome para o certificado.');return}
  if(!f){toast('Escolha o arquivo do certificado (.pfx ou .p12).');return}
  el.disabled=true;
  var lr=new FileReader();
  lr.onload=function(){
    var b64=String(lr.result).split(',')[1]||'';
    window.KlNet.api('POST','/api/certificado',{nome:nome,senha:senha,validade:val,arquivoB64:b64}).then(function(r){
      el.disabled=false;
      if(r.status>=200&&r.status<300){toast('Certificado guardado.');$('#c-senha').value='';$('#c-arq').value='';certCarregar();return}
      toast(certErro(r));
    },function(){el.disabled=false;toast('Sem conexão com o servidor.')});
  };
  lr.onerror=function(){el.disabled=false;toast('Não consegui ler o arquivo.')};
  lr.readAsDataURL(f);
}
function certRemover(el){
  if(!window.confirm('Remover este certificado deste computador?'))return;
  cobrApi('DELETE','/api/certificado/'+encodeURIComponent(el.dataset.id)).then(function(r){if(r){toast('Certificado removido.');certCarregar()}});
}
