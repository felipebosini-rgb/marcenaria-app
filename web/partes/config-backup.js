function backupCfgHTML(){
  if(naNuvem())return '<h2>Backup</h2><div class="banner">Na nuvem, o servidor copia o banco, as configurações, as fotos, os arquivos e os XML das notas uma vez por dia para fora do servidor, e confere a cópia. O destino é definido na implantação.</div>'+
    '<div id="bkp-box"><p class="hint" id="bkp-st">Carregando…</p><div class="actions"><span class="sp"></span><button type="button" class="btn primary" data-action="backup-agora">Fazer backup agora</button></div></div>';
  return '<h2>Backup fora do computador</h2><div class="banner">Se este computador quebrar, os dados e as fotos ficam a salvo. Use um pendrive, HD externo ou a pasta do Google Drive ou OneDrive. O sistema copia sozinho a cada hora.</div>'+
    '<div id="bkp-box">'+fld('bkp-pasta','Pasta do backup','<input id="bkp-pasta" type="text" placeholder="ex.: E:\\ ou C:\\Users\\voce\\Google Drive">')+
    '<p class="hint" id="bkp-st"></p>'+
    '<div class="actions"><button type="button" class="btn" data-action="backup-agora">Fazer backup agora</button><span class="sp"></span><button type="button" class="btn primary" data-action="backup-salvar">Salvar pasta</button></div></div>';
}
function backupPreenche(r){
  if(r&&r.nuvem){
    var s=$('#bkp-st');if(!s)return;var u=r.ultimo;
    if(r.destino==='nenhum'){s.innerHTML='<b style="color:var(--bad)">Backup desligado na implantação.</b> Peça para ligar (KLISTOCCH_BACKUP_DESTINO).';return}
    s.innerHTML=(r.erro?'<b style="color:var(--bad)">Último backup falhou:</b> '+esc(r.erro)+'<br>':'')+
      (u?'Último backup: '+esc(new Date(u.em).toLocaleString('pt-BR'))+(u.provado?', conferido':'')+(u.arquivosNovos?' ('+u.arquivosNovos+' arquivos novos)':'')+'.':'Ainda não houve backup.')+
      (r.atrasado&&u?' <b style="color:var(--bad)">Atrasado: mais de 30 horas.</b>':'')+'<br>Destino: '+esc(r.destino==='s3'?'armazenamento S3/R2 ('+r.onde+')':'pasta '+r.onde)+(r.cifrado?', cifrado':'')+'. Cópias diárias guardadas: '+(r.diarios||0)+'.';
    return;
  }
  var p=$('#bkp-pasta');if(!p)return;
  if(document.activeElement!==p)p.value=r.pasta||'';
  var st=$('#bkp-st');
  if(!r.pasta)st.innerHTML='<b style="color:var(--bad)">Sem backup externo.</b> Hoje as cópias ficam só neste computador ('+esc(r.local)+').';
  else if(r.erro)st.innerHTML='<b style="color:var(--bad)">Backup falhou:</b> '+esc(r.erro);
  else st.textContent=r.ultimo?'Último backup: '+new Date(r.ultimo).toLocaleString('pt-BR')+(r.fotos?' ('+r.fotos+' fotos novas).':'.'):'Aguardando o primeiro backup.';
}
function backupCarregar(){
  if(!$('#bkp-box'))return;
  window.KlNet.api('GET','/api/backup').then(function(r){
    if(r.status===200)return backupPreenche(r.json);
    var b=$('#bkp-box');if(b)b.innerHTML='<p class="muted small">'+(r.status===403?'O backup é configurado no computador do servidor.':'Não foi possível ler o backup.')+'</p>';
  },function(){});
}
function backupSalvar(el,agora){
  el.disabled=true;
  var q=agora?cobrApi('POST','/api/backup/agora',{}):cobrApi('POST','/api/backup',{pasta:$('#bkp-pasta').value.trim()});
  if(agora)toast('Fazendo o backup… pode levar alguns minutos.');
  q.then(function(r){el.disabled=false;if(r){backupPreenche(r);toast(r.erro?'O backup falhou.':(agora?'Backup feito.':'Pasta salva.'))}});
}
