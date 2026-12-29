/* ---------- WhatsApp oficial (Cloud API da Meta): número, chaves e teste. Só na nuvem. ---------- */
function waApiCfgHTML(){
  return '<h2>WhatsApp oficial</h2><div class="banner"><span>Número próprio da empresa na API oficial do WhatsApp (Meta). As mensagens chegam na aba WhatsApp e a equipe responde por lá. Com a atendente com IA ligada (módulo à parte, mais abaixo), ela responde primeiro. '+esc(ondeSenhas())+'</span></div>'+
    '<div id="wa-api-box"><div class="loading">Carregando…</div></div>';
}
function waApiPreenche(r){
  var b=$('#wa-api-box');if(!b)return;
  var dt=function(v){return v?new Date(v).toLocaleString('pt-BR'):''};
  var copia=function(t){return '<button type="button" class="btn sm" data-action="wa-api-copiar" data-t="'+esc(t)+'">Copiar</button>'};
  var st=r.pronto&&r.ligado?'<b>Ligado.</b>':r.ligado?'<b>Incompleto.</b>':'<b>Desligado.</b>';
  b.innerHTML='<p class="small">'+st+(r.numeroExibido?' Número '+esc(r.numeroExibido)+(r.nomeVerificado?' · '+esc(r.nomeVerificado):'')+(r.conferidoEm?' · conferido em '+esc(dt(r.conferidoEm)):''):(r.temToken?' Número ainda não conferido na Meta.':''))+
      (r.ultimoAviso?' Última mensagem recebida: '+esc(dt(r.ultimoAviso))+'.':'')+(r.conversas?' '+r.conversas+' conversa'+(r.conversas===1?'':'s')+'.':'')+'</p>'+
    (r.ultimoErro?'<div class="banner warn"><span>Último erro ('+esc(dt(r.ultimoErro.em))+'): '+esc(r.ultimoErro.texto)+'</span></div>':'')+
    '<ol class="small" style="margin:6px 0 10px 18px;padding:0"><li>No painel da Meta para desenvolvedores, crie um app do tipo Empresa e adicione o produto WhatsApp. O número de teste da Meta já vem pronto.</li>'+
      '<li>Em WhatsApp › Configuração da API, copie a identificação do número (Phone number ID) e um token de acesso. Para usar de verdade, gere um token permanente de um usuário do sistema.</li>'+
      '<li>Em Configurações do app › Básico, copie a chave secreta do app.</li>'+
      '<li>Em WhatsApp › Configuração › Webhook, cole o endereço e o token de verificação abaixo e assine o campo <b>messages</b>.</li></ol>'+
    '<div class="two">'+fld('wa-api-end','Endereço do aviso (webhook)','<div style="display:flex;gap:6px;align-items:center"><input id="wa-api-end" type="text" readonly value="'+esc(r.enderecoAviso||'')+'">'+copia(r.enderecoAviso||'')+'</div>')+
      fld('wa-api-ver','Token de verificação','<div style="display:flex;gap:6px;align-items:center"><input id="wa-api-ver" type="text" readonly value="'+esc(r.tokenVerificacao||'')+'" placeholder="gerado ao salvar">'+(r.tokenVerificacao?copia(r.tokenVerificacao):'')+'</div>')+'</div>'+
    '<div class="two">'+fld('wa-api-num','Identificação do número (Phone number ID)','<input id="wa-api-num" type="text" inputmode="numeric" maxlength="20" autocomplete="off" value="'+esc(r.numeroId||'')+'">')+
      fld('wa-api-waba','Identificação da conta (WhatsApp Business Account ID)','<input id="wa-api-waba" type="text" inputmode="numeric" maxlength="20" autocomplete="off" value="'+esc(r.wabaId||'')+'">','Opcional por enquanto.')+'</div>'+
    '<div class="two">'+fld('wa-api-tok','Token de acesso','<input id="wa-api-tok" type="password" autocomplete="off" placeholder="'+(r.temToken?'•••••• guardado (deixe em branco para manter)':'')+'">')+
      fld('wa-api-seg','Chave secreta do app','<input id="wa-api-seg" type="password" autocomplete="off" placeholder="'+(r.temSegredo?'•••••• guardada (deixe em branco para manter)':'')+'">','Confere que os avisos vieram mesmo da Meta.')+'</div>'+
    '<label class="small" style="display:flex;gap:8px;align-items:center;margin:4px 0 8px"><input id="wa-api-lig" type="checkbox"'+(r.ligado?' checked':'')+'> Receber as mensagens deste número</label>'+
    '<div class="actions"><button type="button" class="btn" data-action="wa-api-conferir"'+(r.temToken?'':' disabled')+'>Conferir na Meta</button><span class="sp"></span><button type="button" class="btn primary" data-action="wa-api-salvar">Salvar WhatsApp</button></div>'+
    '<h3 style="margin-top:14px">Mensagem de teste</h3><p class="hint">Manda o modelo de teste da Meta (hello_world, em inglês) para o número que você digitar. Com o número de teste da Meta, só chega a quem estiver cadastrado como destinatário no painel.</p>'+
    '<div class="two">'+fld('wa-api-teste-num','Mandar para','<input id="wa-api-teste-num" type="tel" inputmode="tel" maxlength="25" placeholder="(41) 99876-5432">')+'<div class="fld" style="align-self:end"><button type="button" class="btn" data-action="wa-api-testar"'+(r.pronto&&r.ligado?'':' disabled')+'>Enviar teste</button></div></div>'+
    (r.moduloAtendente===false?waSemModuloHTML():waQHTML(r)+waAtHTML(r.atendente||{},r.modeloAviso));
}
// questionário de primeiro uso (bloco C): o administrador gera um código e manda "configurar 123456" do WhatsApp dele
function waQHTML(r){
  var q=r.questionario||{},dt=function(v){return v?new Date(v).toLocaleString('pt-BR'):''};
  var st=q.ativo?'<b>Em andamento</b> pelo WhatsApp '+esc(fmtTel(q.numero))+(q.secao?' (parte: '+esc(q.secao)+')':'')+'. Última resposta: '+esc(dt(q.atualizadoEm))+'.':
    q.concluidoEm?'<b>Concluído</b> em '+esc(dt(q.concluidoEm))+'. Para mudar, mande <b>configurar</b> para a atendente, ou ajuste aqui embaixo.':
    q.passo?'<b>Parado no meio</b> (parte: '+esc(q.secao||'')+'). Para continuar, mande <b>configurar</b> do WhatsApp '+esc(fmtTel(q.numero))+'.':'<b>Ainda não feito.</b>';
  var pend=(q.confirmacoes||[]).map(function(x){return esc(x.nome)+' ('+esc(fmtTel(x.numero))+')'}).join(', ');
  var md=(r.modelos||[]).map(function(x){return esc(x.nome)+': '+esc({APPROVED:'aprovado',PENDING:'em análise',REJECTED:'recusado',EXISTENTE:'já existia',erro:'não enviado'}[x.status]||String(x.status||'').toLowerCase())}).join(' · ');
  return '<h3 style="margin-top:18px">Configurar pelo WhatsApp</h3>'+
    '<p class="small">'+st+'</p>'+(pend?'<p class="small">Esperando a pessoa confirmar o próprio WhatsApp (mandando "confirmar" e o código): '+pend+'.</p>':'')+(md?'<p class="small">Mensagens modelo na Meta: '+md+'. Toque em "Conferir na Meta" para atualizar.</p>':'')+
    '<p class="hint">A atendente faz as perguntas uma por vez (nome, horário, quem aprova cada área, prazos, marceneiros, base de respostas, cobrança e mensagens modelo) e grava cada resposta na hora. Gere o código e mande a mensagem do <b>seu</b> WhatsApp: o número fica ligado ao seu usuário.</p>'+
    '<div id="wa-q-box"></div>'+
    '<div class="actions"><button type="button" class="btn" data-action="wa-q-codigo"'+(r.pronto&&r.ligado?'':' disabled')+'>Gerar código</button></div>';
}
function waQCodigo(el){
  el.disabled=true;
  cobrApi('POST','/api/whatsapp/questionario/codigo',{}).then(function(r){
    el.disabled=false;if(!r)return;
    var b=$('#wa-q-box');if(b)b.innerHTML='<div class="banner"><span>Mande <b>configurar '+esc(r.codigo)+'</b> do seu WhatsApp para o número da atendente'+(r.numeroExibido?' ('+esc(r.numeroExibido)+')':'')+'. O código vale até '+esc(new Date(r.expiraEm).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}))+'.</span></div>';
  });
}
// atendente com IA (bloco B): nome, base de respostas, limite de gasto, horário. No bloco C o questionário do WhatsApp preenche o mesmo.
var DIAS_WA=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
// sem o módulo "Atendente de WhatsApp": o WhatsApp oficial continua recebendo e a equipe responde pela aba WhatsApp
function waSemModuloHTML(){
  return '<h3 style="margin-top:18px">Atendente (IA)</h3><div class="banner"><span><b>Atendente com IA: módulo não contratado.</b> Fale com o fornecedor. Sem ele, as mensagens continuam chegando e a equipe responde pela aba WhatsApp.</span></div>';
}
function waAtHTML(a,mod){
  var h=a.horario||null,dias=h?h.dias:[1,2,3,4,5];
  var st=a.pronta?'<b>Atendente ligada.</b> Ela responde às conversas novas e às que estão com ela.':a.ligada?'<b>Atendente ligada, mas parada:</b> '+(!a.chaveClaude?'falta a chave da API do Claude no servidor.':'o WhatsApp acima está desligado ou incompleto.'):'<b>Atendente desligada.</b> As mensagens ficam guardadas para uma pessoa responder.';
  var gasto='Gasto de hoje: US$ '+Number(a.gastoHoje||0).toFixed(2).replace('.',',')+' de US$ '+Number(a.limiteDia||2).toFixed(2).replace('.',',')+(a.pedidosHoje?' ('+a.pedidosHoje+' resposta'+(a.pedidosHoje===1?'':'s')+' da IA)':'')+(a.transcricoesHoje?' ('+a.transcricoesHoje+' áudio'+(a.transcricoesHoje===1?'':'s')+' transcrito'+(a.transcricoesHoje===1?'':'s')+')':'')+'. Gasto do mês: US$ '+Number(a.gastoMes||0).toFixed(2).replace('.',',')+'.';
  return '<h3 style="margin-top:18px">Atendente (IA)</h3>'+
    (a.ligada?'<div class="actions" style="margin:4px 0"><button type="button" class="btn danger sm" data-action="wa-at-desligar">Desligar atendente</button><span class="small muted">Na hora: as conversas passam a ficar só com a equipe.</span></div>':'')+
    '<p class="small">'+st+' '+esc(gasto)+(a.chaveClaude?'':' <span class="muted">Chave do Claude: não configurada (KLISTOCCH_CLAUDE_CHAVE).</span>')+(a.transcricao?'':' <span class="muted">Áudios: sem transcrição configurada (KLISTOCCH_TRANSCRICAO_CHAVE); ela pede para a pessoa escrever.</span>')+'</p>'+
    '<p class="hint">Ela é sempre simpática, cumprimenta pelo nome, não puxa assunto de projeto antes do cliente, não fala de preço nem confirma visita sozinha: o que não souber, passa para uma pessoa e avisa o responsável da área pelo WhatsApp (telefone e áreas em Usuários › WhatsApp). Essas regras são fixas.</p>'+
    '<div class="two">'+fld('wa-at-nome','Nome da atendente','<input id="wa-at-nome" type="text" maxlength="30" placeholder="Lia" value="'+esc(a.nome||'')+'">')+
      fld('wa-at-emp','Nome da empresa nas mensagens','<input id="wa-at-emp" type="text" maxlength="60" placeholder="'+esc(a.empresaPadrao||'')+'" value="'+esc(a.empresa||'')+'">','Em branco: o nome do cadastro da empresa.')+'</div>'+
    fld('wa-at-base','Base de respostas (o que ela pode afirmar)','<textarea id="wa-at-base" rows="7" maxlength="8000" placeholder="Região que atendemos: Curitiba e região metropolitana.&#10;Prazo médio de entrega: 45 dias depois da aprovação do projeto.&#10;Trabalhamos com MDF, laca e madeira maciça.&#10;Garantia: 5 anos.&#10;Endereço da loja e horário: ...">'+esc(a.base||'')+'</textarea>','Sem preços. O que não estiver aqui, ela diz que vai confirmar e passa para a equipe.')+
    '<div class="two">'+fld('wa-at-lim','Limite de gasto por dia (US$)','<input id="wa-at-lim" type="text" inputmode="decimal" maxlength="6" value="'+esc(String(a.limiteDia||2).replace('.',','))+'">','Chegou ao limite: as conversas passam para a equipe até o dia seguinte e o dono é avisado.')+
      fld('wa-at-emo','Emojis','<select id="wa-at-emo"><option value="1"'+(a.emojis!==false?' selected':'')+'>Sim, poucos</option><option value="0"'+(a.emojis===false?' selected':'')+'>Não</option></select>')+'</div>'+
    '<div class="fld"><label><input id="wa-at-hor" type="checkbox"'+(h?' checked':'')+'> Horário de atendimento</label><div class="small" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:4px">'+
      DIAS_WA.map(function(d,i){return '<label style="display:flex;gap:3px;align-items:center"><input type="checkbox" class="wa-at-dia" value="'+i+'"'+(dias.indexOf(i)>=0?' checked':'')+'>'+d+'</label>'}).join('')+
      '<input id="wa-at-ini" type="time" value="'+esc(h?h.inicio:'08:00')+'" style="width:auto"> às <input id="wa-at-fim" type="time" value="'+esc(h?h.fim:'18:00')+'" style="width:auto"></div>'+
      '<div class="two" style="margin-top:6px">'+fld('wa-at-fora','Fora do horário','<select id="wa-at-fora"><option value="responder"'+(!h||h.fora!=='anotar'?' selected':'')+'>Ela responde mesmo assim</option><option value="anotar"'+(h&&h.fora==='anotar'?' selected':'')+'>Só avisa o horário e guarda a mensagem</option></select>')+
      fld('wa-at-htxt','Como ela fala o horário','<input id="wa-at-htxt" type="text" maxlength="80" placeholder="de segunda a sexta, das 8h às 18h" value="'+esc(h&&h.texto||'')+'">')+'</div></div>'+
    '<div class="two">'+fld('wa-at-mod','Modelo aprovado para avisar a equipe (opcional)','<input id="wa-at-mod" type="text" maxlength="60" placeholder="aviso_equipe" value="'+esc(mod&&mod.nome||'')+'">','Fora das 24 h depois da última mensagem da pessoa, o WhatsApp só entrega modelos aprovados pela Meta. Um modelo com uma variável no corpo. Sem ele, o aviso aparece na tela do sistema.')+'<div></div></div>'+
    '<label class="small" style="display:flex;gap:8px;align-items:center;margin:4px 0 8px"><input id="wa-at-lig" type="checkbox"'+(a.ligada?' checked':'')+(a.chaveClaude?'':' disabled')+'> Ligar a atendente</label>'+
    '<div class="actions"><span class="sp"></span><button type="button" class="btn primary" data-action="wa-at-salvar">Salvar atendente</button></div>';
}
function waAtSalvar(el){
  var dias=Array.prototype.slice.call(document.querySelectorAll('.wa-at-dia')).filter(function(x){return x.checked}).map(function(x){return Number(x.value)});
  var at={nome:$('#wa-at-nome').value.trim(),empresa:$('#wa-at-emp').value.trim(),base:$('#wa-at-base').value,limiteDia:$('#wa-at-lim').value.trim()||'2',emojis:$('#wa-at-emo').value==='1',ligada:$('#wa-at-lig').checked,
    horario:$('#wa-at-hor').checked?{dias:dias,inicio:$('#wa-at-ini').value,fim:$('#wa-at-fim').value,fora:$('#wa-at-fora').value,texto:$('#wa-at-htxt').value.trim()}:null};
  var mod=$('#wa-at-mod').value.trim();
  el.disabled=true;
  cobrApi('POST','/api/whatsapp/config',{atendente:at,modeloAviso:mod?{nome:mod,idioma:'pt_BR'}:null}).then(function(r){el.disabled=false;if(r){waApiPreenche(r);toast('Atendente salva.')}});
}
function waApiCarregar(){
  if(!$('#wa-api-box'))return;
  window.KlNet.api('GET','/api/whatsapp/config').then(function(r){
    if(r.status===200)return waApiPreenche(r.json);
    var b=$('#wa-api-box');if(b)b.innerHTML='<p class="muted small">'+(r.status===403?'Seu perfil não configura o WhatsApp.':'Não foi possível ler a configuração do WhatsApp.')+'</p>';
  },function(){});
}
function waApiDados(){return {numeroId:$('#wa-api-num').value.trim(),wabaId:$('#wa-api-waba').value.trim(),token:$('#wa-api-tok').value.trim(),segredoApp:$('#wa-api-seg').value.trim(),ligado:$('#wa-api-lig').checked}}
function waApiSalvar(el){
  el.disabled=true;
  cobrApi('POST','/api/whatsapp/config',waApiDados()).then(function(r){el.disabled=false;if(r){waApiPreenche(r);toast('WhatsApp salvo.')}});
}
function waApiConferir(el){
  el.disabled=true;
  cobrApi('POST','/api/whatsapp/conferir',{}).then(function(r){el.disabled=false;if(r){waApiPreenche(r);toast('Número conferido na Meta: '+(r.numeroExibido||'')+'.')}else waApiCarregar()});
}
function waApiTestar(el){
  var n=$('#wa-api-teste-num').value.trim();if(!n){toast('Digite o número para o teste.');return}
  el.disabled=true;
  cobrApi('POST','/api/whatsapp/testar',{numero:n}).then(function(r){el.disabled=false;if(r)toast('Mensagem de teste enviada. Confira o WhatsApp do número.')});
}
