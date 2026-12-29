function acessoCfgHTML(){
  return '<h2>Acesso (nuvem)</h2><div class="banner"><span>Cada pessoa do escritório entra com o próprio usuário e senha. Os celulares da obra usam o endereço e a chave abaixo.</span></div>'+
    '<div id="ac-box"><div class="loading">Carregando…</div></div>';
}
function acessoCarregar(){
  if(!$('#ac-box'))return;
  Promise.all([window.KlNet.api('GET','/api/sessao'),window.KlNet.api('GET','/api/usuarios'),window.KlNet.api('GET','/api/info'),window.KlNet.api('GET','/api/perfis')]).then(function(rs){
    var b=$('#ac-box');if(!b)return;
    if(rs[0].status!==200){b.innerHTML='<p class="muted small">Não foi possível ler os usuários.</p>';return}
    var eu=rs[0].json,us=(rs[1].json&&rs[1].json.usuarios)||[],pfs=(rs[1].json&&rs[1].json.perfis)||[],inf=rs[2].json||{},adm=!!eu.admin;
    var pfx=rs[3]&&rs[3].status===200&&rs[3].json?rs[3].json:null;if(pfx){pfs=pfx.perfis||pfs;S.acPerfis=pfs;S.acPermissoes=pfx.permissoes||[]}
    if(S.euAdmin!==adm){S.euAdmin=adm;render();return}
    var PAPEL={admin:'Administrador',escritorio:'Escritório'};
    // perfil: o que cada um vê e faz no financeiro (o servidor aplica; aqui só mostra e, para o administrador, troca)
    var PF={};pfs.forEach(function(p){PF[p.id]=p});
    var pfNome=function(u){var p=PF[u.perfil];return p?(p.nome+(p.personalizado?' (personalizado)':'')):(u.perfilNome||'Sem perfil')};
    S.acUsuarios=us;
    var nAj=function(u){return (u.permsMais||[]).length+(u.permsMenos||[]).length};
    var pfPerms=function(u){var p=PF[u.perfil],ids=u.permsNomes?(u.perms||[]):(p?p.perms||[]:[]),L=(u.permsNomes||(p?p.permsNomes:[])||[]).filter(function(n,i){return permVisivel(ids[i])});if(u.perfil==='admin')return 'Tudo, inclusive as configurações (banco, certificado, nota fiscal, backup e usuários).';return L.length?L.join(' · '):'Nenhuma permissão.'};
    var pfOpts=function(u){return pfs.map(function(p){return opt(p.id,p.nome+(p.personalizado?' (personalizado)':''),u.perfil===p.id)}).join('')};
    b.innerHTML='<div class="two"><div><h3>Celulares da obra</h3>'+(adm?'<p class="small">Endereço: <b>'+esc(inf.endereco||'')+'</b><br>Chave: <b style="font-size:16px">'+esc(inf.chaveCampo||'')+'</b></p>':'<p class="small muted">A chave dos celulares fica com o administrador.</p>')+'</div>'+
      '<div><h3>Você</h3><p class="small">Entrou como <b>'+esc(eu.nome||eu.usuario)+'</b> ('+esc(eu.usuario)+') · perfil '+esc(eu.perfilNome||PAPEL[eu.papel]||'')+'.</p><div class="actions"><button type="button" class="btn" data-action="ac-sair">Sair deste computador</button></div></div></div>'+
      '<h3>Usuários do escritório</h3><p class="hint">O perfil diz o que cada pessoa vê e faz. Administrador: tudo, inclusive banco, certificado, nota fiscal, backup e usuários. Financeiro: todo o dinheiro (receber, pagar, saldos, custos), sem as configurações. Escritório: clientes, projetos, agenda e compras, cria compromissos, recebe as parcelas dos projetos, mas não vê contas a pagar nem o preço das notas de compra. Só o administrador muda o perfil; quem tem o perfil mudado precisa entrar de novo. Em Permissões, o administrador dá ou tira permissões de uma pessoa sem mexer no perfil dela; vale na próxima ação, sem entrar de novo. Em Perfis, logo abaixo, o administrador cria perfis e escolhe as permissões de cada um.</p><div class="small">'+us.map(function(u){
        var eh=u.usuario===eu.usuario;
        return '<div class="row" style="display:flex;gap:8px;align-items:center;padding:6px 0;flex-wrap:wrap;border-bottom:1px solid var(--line)"><span style="flex:1;min-width:220px"><b>'+esc(u.nome)+'</b> · '+esc(u.usuario)+' · <b>'+esc(pfNome(u))+'</b>'+(nAj(u)?' + '+nAj(u)+' ajuste'+(nAj(u)===1?'':'s'):'')+(u.ultimoAcesso?' · último acesso '+esc(new Date(u.ultimoAcesso).toLocaleString('pt-BR')):'')+'<br><span class="muted">Pode: '+esc(pfPerms(u))+'</span>'+(u.telefone||(u.aprova||[]).length?'<br><span class="muted">WhatsApp: '+esc(u.telefone?fmtTel(u.telefone):'sem telefone')+((u.aprova||[]).length?' · aprova '+esc(u.aprova.map(function(a){return AREAS_WA[a]||a}).join(', ')):'')+'</span>':'')+'</span>'+(adm?'<button type="button" class="btn sm" data-action="ac-wa" data-u="'+esc(u.usuario)+'">WhatsApp</button>':'')+
          (adm&&!eh?'<select class="sm" style="width:auto;flex:0 0 auto;padding:4px 8px" data-ac-perfil="'+esc(u.usuario)+'" aria-label="Perfil de '+esc(u.usuario)+'">'+pfOpts(u)+'</select>'+(u.perfil!=='admin'?'<button type="button" class="btn sm" data-action="ac-perms" data-u="'+esc(u.usuario)+'">Permissões</button>':'')+'<button type="button" class="btn sm" data-action="ac-senha-redef" data-u="'+esc(u.usuario)+'">Redefinir senha</button><button type="button" class="btn sm" data-action="ac-remover" data-u="'+esc(u.usuario)+'">Remover</button>':'')+'</div>'}).join('')+'</div>'+
      (adm?'<form data-form="ac-novo" style="margin-top:10px"><div class="two">'+fld('ac-nome','Nome','<input id="ac-nome" name="nome" type="text" maxlength="60" autocomplete="off">')+fld('ac-u','Usuário','<input id="ac-u" name="usuario" type="text" maxlength="60" autocapitalize="off" spellcheck="false" autocomplete="off">','Letras minúsculas, números, ponto, @ ou traço.')+'</div>'+
      '<div class="two">'+fld('ac-s','Senha inicial',senhaInput('ac-s','senha','new-password'),'Pelo menos 10 caracteres. A pessoa pode trocar depois.')+fld('ac-p','Perfil','<select id="ac-p" name="perfil">'+pfOpts({perfil:'escritorio'})+'</select>')+'</div>'+
      '<div class="actions"><span class="sp"></span><button class="btn primary" type="submit">Adicionar usuário</button></div></form>':'')+
      (adm&&pfx?perfisHTML(pfs):'')+
      '<form data-form="ac-senha" style="margin-top:10px"><h3>Trocar minha senha</h3><div class="two">'+fld('ac-atual','Senha atual',senhaInput('ac-atual','atual','current-password'))+fld('ac-nova','Senha nova',senhaInput('ac-nova','nova','new-password'),'Pelo menos 10 caracteres. Os outros computadores em que você entrou vão pedir a senha de novo.')+'</div>'+
      '<div class="actions"><span class="sp"></span><button class="btn primary" type="submit">Trocar senha</button></div></form>';
  },function(){var b=$('#ac-box');if(b)b.innerHTML='<p class="muted small">Sem conexão com o servidor.</p>'});
}
/* ---------- perfis e permissões (só administrador, na nuvem) ---------- */
function perfisHTML(pfs){
  return '<h3 style="margin-top:16px">Perfis</h3><p class="hint">Cada perfil reúne as permissões de quem o usa. Administrador tem sempre tudo. Financeiro e Escritório vêm prontos e podem ser ajustados. A mudança vale na próxima ação de quem usa o perfil, sem precisar entrar de novo.</p><div class="small">'+
    pfs.map(function(p){
      var tag=p.id==='admin'?'':p.personalizado?' (personalizado)':p.alterado?' (alterado)':'';
      var nomes=(p.permsNomes||[]).filter(function(n,i){return permVisivel((p.perms||[])[i])});
      var pode=p.id==='admin'?'Tudo, inclusive as configurações.':(nomes.length?nomes.join(' · '):'Nenhuma permissão.');
      var bt=p.id==='admin'?'':'<button type="button" class="btn sm" data-action="pf-edita" data-p="'+esc(p.id)+'">Editar</button>'+
        (p.pronto&&p.alterado?'<button type="button" class="btn sm" data-action="pf-padrao" data-p="'+esc(p.id)+'">Voltar ao padrão</button>':'')+
        (p.personalizado?'<button type="button" class="btn sm" data-action="pf-apaga" data-p="'+esc(p.id)+'">Excluir</button>':'');
      return '<div class="row" style="display:flex;gap:8px;align-items:center;padding:6px 0;flex-wrap:wrap;border-bottom:1px solid var(--line)"><span style="flex:1;min-width:220px"><b>'+esc(p.nome)+'</b>'+esc(tag)+' · '+(p.usuarios||0)+' usuário'+((p.usuarios||0)===1?'':'s')+'<br><span class="muted">Pode: '+esc(pode)+'</span></span>'+bt+'</div>';
    }).join('')+'</div><div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="pf-novo">Novo perfil</button></div>';
}
function pfById(id){return (S.acPerfis||[]).find(function(p){return p.id===id})}
function modalPerfil(id){
  var p=id?pfById(id):null;
  if(id&&!p){toast('Perfil não encontrado. Atualize a tela.');return}
  if(p&&p.id==='admin')return;
  var tem=p?p.perms:['agenda.editar'],grupos={};
  (S.acPermissoes||[]).forEach(function(x){(grupos[x.grupo]=grupos[x.grupo]||[]).push(x)});
  var caixas=Object.keys(grupos).map(function(g){
    return '<fieldset class="pf-grupo"><legend>'+esc(g)+'</legend>'+grupos[g].map(function(x){
      if(!permVisivel(x.id))return tem.indexOf(x.id)>=0?'<input type="hidden" name="perm" value="'+esc(x.id)+'">':'';
      return '<label><input type="checkbox" name="perm" value="'+esc(x.id)+'"'+(tem.indexOf(x.id)>=0?' checked':'')+'><span>'+esc(x.nome)+'</span></label>';
    }).join('')+'</fieldset>';
  }).join('');
  openModal('<form data-form="perfil" data-id="'+esc(id||'')+'"><h2>'+(p?'Editar perfil':'Novo perfil')+'</h2>'+
    (p&&p.usuarios?'<p class="lead small">'+p.usuarios+' usuário'+(p.usuarios===1?' usa':'s usam')+' este perfil. A mudança vale para '+(p.usuarios===1?'ele':'todos')+' na próxima ação.</p>':'')+
    fld('f-pfn','Nome do perfil','<input id="f-pfn" name="nome" type="text" maxlength="60" required value="'+esc(p?p.nome:'')+'">',p?'':'Ex.: Montador, Projetista, Vendedor.')+
    '<p class="small" style="margin:8px 0">Permissões</p>'+caixas+
    actions('',p?'Salvar perfil':'Criar perfil')+'</form>');
}
function subPerfil(f){
  var fd=formObj(f),id=f.dataset.id,nome=String(fd.get('nome')||'').trim(),perms=fd.getAll('perm');
  if(!nome){toast('Informe o nome do perfil.');return false}
  var r=id?cobrApi('PATCH','/api/perfis/'+encodeURIComponent(id),{nome:nome,perms:perms}):cobrApi('POST','/api/perfis',{nome:nome,perms:perms});
  return r.then(function(j){if(!j)return false;toast(id?'Perfil salvo.':'Perfil criado. Escolha-o ao adicionar ou editar um usuário.');acessoCarregar();return true});
}
function perfilPadrao(id){
  var p=pfById(id);if(!p)return;
  if(!window.confirm('Voltar o perfil '+p.nome+' ao padrão? O nome e as permissões voltam a ser os do sistema.'))return;
  cobrApi('PATCH','/api/perfis/'+encodeURIComponent(id),{padrao:true}).then(function(j){if(j){toast('Perfil de volta ao padrão.');acessoCarregar()}});
}
function perfilApaga(id){
  var p=pfById(id);if(!p)return;
  if(p.usuarios){toast('O perfil '+p.nome+' ainda é usado por '+p.usuarios+' usuário(s). Troque o perfil deles antes de excluir.',true);return}
  if(!window.confirm('Excluir o perfil '+p.nome+'?'))return;
  cobrApi('DELETE','/api/perfis/'+encodeURIComponent(id)).then(function(j){if(j){toast('Perfil excluído.');acessoCarregar()}});
}
function acessoNovo(f){
  var fd=formObj(f);
  // fica na tela (não é janela): devolve false para o botão voltar ao normal
  return cobrApi('POST','/api/usuarios',{nome:String(fd.get('nome')||'').trim(),usuario:String(fd.get('usuario')||'').trim(),senha:String(fd.get('senha')||''),perfil:String(fd.get('perfil')||'escritorio')}).then(function(r){if(r){toast('Usuário adicionado.');acessoCarregar()}return false});
}
function acessoSenha(f){
  var fd=formObj(f);
  return cobrApi('POST','/api/senha',{atual:String(fd.get('atual')||''),nova:String(fd.get('nova')||'')}).then(function(r){if(r){toast('Senha trocada.');f.reset();senhaOculta(f)}return false});
}
function acessoPapel(el){
  cobrApi('PATCH','/api/usuarios/'+encodeURIComponent(el.dataset.acPapel),{papel:el.value}).then(function(r){if(r)toast('Papel alterado.');acessoCarregar()});
}
function acessoPerfil(el){
  var au=acUsuario(el.dataset.acPerfil),naj=au?(au.permsMais||[]).length+(au.permsMenos||[]).length:0;
  if(!window.confirm('Mudar o perfil de '+el.dataset.acPerfil+'? A pessoa vai precisar entrar de novo.'+(naj&&el.value!=='admin'?' Os ajustes de permissão dela continuam valendo (onde ainda fizerem diferença no perfil novo); para tirá-los, use Permissões > Voltar ao perfil.':''))){acessoCarregar();return}
  cobrApi('PATCH','/api/usuarios/'+encodeURIComponent(el.dataset.acPerfil),{perfil:el.value}).then(function(r){if(r)toast('Perfil alterado. A pessoa entra de novo com as permissões novas.');acessoCarregar()});
}
function acessoRedefinir(el){
  var s=window.prompt('Nova senha para '+el.dataset.u+' (pelo menos 10 caracteres). A pessoa vai precisar entrar de novo.');
  if(!s)return;
  cobrApi('PATCH','/api/usuarios/'+encodeURIComponent(el.dataset.u),{senha:s}).then(function(r){if(r){toast('Senha redefinida.');acessoCarregar()}});
}
/* ---------- permissões de um usuário (ajuste sobre o perfil; o servidor guarda só a diferença) ---------- */
function acUsuario(u){return (S.acUsuarios||[]).find(function(x){return x.usuario===u})}
function modalPermsUsuario(usuario){
  var u=acUsuario(usuario);
  if(!u){toast('Usuário não encontrado. Atualize a tela.');return}
  if(u.perfil==='admin')return;
  var base=u.permsPerfil||[],tem=u.perms||[],grupos={},p=pfById(u.perfil);
  (S.acPermissoes||[]).forEach(function(x){(grupos[x.grupo]=grupos[x.grupo]||[]).push(x)});
  var caixas=Object.keys(grupos).map(function(g){
    return '<fieldset class="pf-grupo"><legend>'+esc(g)+'</legend>'+grupos[g].map(function(x){
      var doPerfil=base.indexOf(x.id)>=0,marca=tem.indexOf(x.id)>=0;
      if(!permVisivel(x.id))return marca?'<input type="hidden" name="perm" value="'+esc(x.id)+'">':'';
      var tag=doPerfil?(marca?'do perfil':'tirada desta pessoa'):(marca?'a mais para esta pessoa':'');
      return '<label><input type="checkbox" name="perm" value="'+esc(x.id)+'"'+(marca?' checked':'')+'><span>'+esc(x.nome)+(tag?' <span class="muted">('+esc(tag)+')</span>':'')+'</span></label>';
    }).join('')+'</fieldset>';
  }).join('');
  var aj=(u.permsMais||[]).length+(u.permsMenos||[]).length;
  openModal('<form data-form="ac-perms" data-u="'+esc(u.usuario)+'"><h2>Permissões de '+esc(u.nome||u.usuario)+'</h2>'+
    '<p class="lead small">Perfil '+esc(p?p.nome:(u.perfilNome||''))+'. O que você marcar ou desmarcar aqui vale só para esta pessoa; o perfil não muda. Se o perfil mudar depois, a mudança chega nela, menos no que foi ajustado aqui. Vale na próxima ação, sem precisar entrar de novo.</p>'+
    caixas+
    actions(aj?'<button type="button" class="btn" data-action="ac-perms-perfil" data-u="'+esc(u.usuario)+'">Voltar ao perfil</button>':'','Salvar permissões')+'</form>');
}
function subPermsUsuario(f){
  var fd=formObj(f),u=f.dataset.u;
  return cobrApi('PATCH','/api/usuarios/'+encodeURIComponent(u),{perms:fd.getAll('perm')}).then(function(j){if(!j)return false;toast('Permissões salvas. Valem na próxima ação da pessoa.');acessoCarregar();return true});
}
function permsUsuarioPerfil(u){
  if(!window.confirm('Tirar os ajustes de '+u+'? As permissões voltam a ser só as do perfil.'))return;
  cobrApi('PATCH','/api/usuarios/'+encodeURIComponent(u),{perms:null}).then(function(j){if(j){closeModal();toast('Permissões de volta ao perfil.');acessoCarregar()}});
}
/* ---------- telefone do WhatsApp e áreas que a pessoa aprova (só administrador) ---------- */
var AREAS_WA={agenda:'Agenda e visitas',orcamentos:'Orçamentos',financeiro:'Financeiro',posvenda:'Pós-venda'};
function fmtTel(n){var d=String(n||'').replace(/\D/g,''),m=/^55([1-9]{2})(9?\d{4})(\d{4})$/.exec(d);return m?'+55 ('+m[1]+') '+m[2]+'-'+m[3]:(d?'+'+d:'')}
function modalWaUsuario(usuario){
  var u=acUsuario(usuario);
  if(!u){toast('Usuário não encontrado. Atualize a tela.');return}
  var tem=u.aprova||[];
  openModal('<form data-form="ac-wa" data-u="'+esc(u.usuario)+'"><h2>WhatsApp de '+esc(u.nome||u.usuario)+'</h2>'+
    '<p class="lead small">Com o telefone, a atendente reconhece esta pessoa quando ela escrever e pode mandar a ela os pedidos de aprovação das áreas marcadas. Cada pessoa precisa de um número próprio.</p>'+
    fld('f-watel','Telefone do WhatsApp','<input id="f-watel" name="telefone" type="tel" inputmode="tel" maxlength="25" autocomplete="off" value="'+esc(u.telefone?fmtTel(u.telefone):'')+'" placeholder="(41) 99876-5432">','Com DDD. Em branco, tira o telefone.')+
    '<fieldset class="pf-grupo"><legend>Aprova pelo WhatsApp</legend>'+Object.keys(AREAS_WA).map(function(a){return '<label><input type="checkbox" name="aprova" value="'+a+'"'+(tem.indexOf(a)>=0?' checked':'')+'><span>'+esc(AREAS_WA[a])+'</span></label>'}).join('')+'</fieldset>'+
    '<label class="small" style="display:flex;gap:8px;align-items:center;margin:8px 0"><input type="checkbox" name="marceneiro" value="1"'+(u.marceneiro?' checked':'')+'> Marceneiro (nas próximas fases, recebe o serviço do dia e a agenda pelo WhatsApp)</label>'+
    actions('','Salvar')+'</form>');
}
function subWaUsuario(f){
  var fd=formObj(f);
  return cobrApi('PATCH','/api/usuarios/'+encodeURIComponent(f.dataset.u),{telefone:String(fd.get('telefone')||'').trim(),aprova:fd.getAll('aprova'),marceneiro:fd.get('marceneiro')==='1'}).then(function(j){if(!j)return false;toast('WhatsApp da pessoa salvo.');acessoCarregar();return true});
}
