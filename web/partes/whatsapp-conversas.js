/* ---------- WhatsApp: conversas e decisões (bloco E) ---------- */
// aparece na nuvem para quem atende as conversas ou responde aos pedidos de aprovação da atendente
function waNoMenu(){return !window.KL_CAMPO&&!!window.KL_NUVEM&&(temPerm('whatsapp.atender')||(temModulo('atendente')&&temPerm('whatsapp.aprovar')))}
function waPendentes(){return (S.aprovacoes||[]).filter(function(a){return a.status==='pendente'}).sort(function(a,b){return String(a.criadaEm).localeCompare(String(b.criadaEm))})}
function waContagem(){
  var n=temPerm('whatsapp.atender')?(S.conversas||[]).reduce(function(t,c){return t+(c.estado!=='encerrada'&&c.naoLidas>0?1:0)},0):0;
  return n+(temModulo('atendente')&&temPerm('whatsapp.aprovar')?waPendentes().length:0);
}
var WA_ESTADO={ia:['Atendente','fin'],humano:['Equipe','warn'],encerrada:['Encerrada','']};
var WA_SOL={nova:'Novo',aguardando_info:'Esperando informação',visita_marcada:'Visita marcada',virou_projeto:'Virou projeto',descartada:'Descartado'};
function waContato(c){return (S.contatosWhatsapp||[]).find(function(x){return x.id===(c&&c.contatoId)})||{}}
function waNome(c){var k=waContato(c);return k.nomeCadastro||k.nomeWhatsapp||waFone(c&&c.numero)}
function waFone(n){n=String(n||'');var m=/^55(\d{2})(\d{4,5})(\d{4})$/.exec(n);return m?'('+m[1]+') '+m[2]+'-'+m[3]:(n?'+'+n:'')}
function waQuando(v){if(!v)return '';var d=new Date(v),h=new Date();return d.toDateString()===h.toDateString()?d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}):d.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})+' '+d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}
function waUsuario(u){return u||''}
function viewWhatsapp(){
  var h='';
  if(temModulo('atendente')&&temPerm('whatsapp.aprovar'))h+=waDecisoesHTML();
  if(temPerm('whatsapp.atender'))h+=waConversasHTML();
  return h||'<div class="sec-empty">Seu perfil não atende o WhatsApp.</div>';
}
// os mesmos botões do WhatsApp (aprovacoes.js): opções e "Outra data", Desmarcar/Manter, Virar projeto/Descartar/Depois
function waBotoes(a){
  var b=function(op,t,cls){return '<button type="button" class="btn sm'+(cls?' '+cls:'')+'" data-action="wa-dec" data-id="'+esc(a.id)+'" data-op="'+op+'">'+esc(t)+'</button>'};
  if(a.tipo==='visita'){
    var h=(a.opcoes||[]).map(function(o,i){return b('o'+i,fmtDate(o.data).slice(0,5)+' '+(o.periodo==='manha'?'manhã':o.periodo==='tarde'?'tarde':o.hora),'primary')}).join('')+
      '<button type="button" class="btn sm" data-action="wa-outra" data-id="'+esc(a.id)+'">Outra data</button>';
    if(S.waOutra===a.id)h+='<span style="display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap"><input type="date" id="wa-od-'+esc(a.id)+'" aria-label="Dia proposto"><input type="time" id="wa-oh-'+esc(a.id)+'" aria-label="Horário proposto" value="14:00">'+b('outra','Mandar à cliente','primary')+'</span>';
    return h;
  }
  if(a.tipo==='cancelar_visita')return b('cancelar','Desmarcar','danger')+b('manter','Manter');
  if(a.tipo==='virar_projeto')return b('projeto','Virar projeto','primary')+b('descartar','Descartar')+b('depois','Depois');
  return '';
}
function waDecisoesHTML(){
  var L=waPendentes(),TIT={visita:'Visita técnica',cancelar_visita:'Desmarcar visita',virar_projeto:'Virar projeto?'};
  var h='<section class="p-sec"><h3>Aguardando sua decisão'+(L.length?' <span class="badge warn">'+L.length+'</span>':'')+'</h3>';
  h+=L.length?L.map(function(a){
    return '<div class="wa-dec"><b>'+esc(TIT[a.tipo]||'Pedido')+'</b> <span class="small muted">'+esc(waQuando(a.criadaEm))+((a.para||[]).length?' · enviado a '+esc(a.para.map(waUsuario).join(', ')):' · ninguém recebeu pelo WhatsApp')+'</span>'+
      '<p>'+esc(String(a.resumo||'').replace(/\n?Qual confirmo\?$|\n?Desmarco\?$/,''))+'</p><div class="acts">'+waBotoes(a)+'</div></div>';
  }).join(''):'<div class="sec-empty">Nenhum pedido da atendente esperando.</div>';
  var P=(S.aprovacoes||[]).filter(function(a){return a.status==='proposta'&&a.proposta});
  if(P.length)h+='<p class="small muted">Esperando a cliente responder: '+P.map(function(a){return esc(a.nome||'cliente')+' ('+esc(fmtDate(a.proposta.data).slice(0,5)+' '+a.proposta.hora)+')'}).join('; ')+'.</p>';
  // pedidos de orçamento que a atendente registrou e ainda não viraram projeto
  var So=(S.solicitacoes||[]).filter(function(x){return x.status==='nova'||x.status==='aguardando_info'||x.status==='visita_marcada'}).sort(function(a,b){return String(b.criadaEm).localeCompare(String(a.criadaEm))});
  if(So.length){
    h+='<h3 style="margin-top:16px">Pedidos de orçamento do WhatsApp <span class="small">'+So.length+'</span></h3>'+So.map(function(x){
      return '<div class="wa-dec" style="border-left-color:var(--orc-bar)"><b>'+esc(x.nome||waFone(x.numero))+'</b> <span class="badge orc">'+esc(WA_SOL[x.status]||x.status)+'</span> <span class="small muted">'+esc(waQuando(x.criadaEm))+'</span>'+
        '<p>'+esc([x.descricao,x.ambientes&&'Ambientes: '+x.ambientes,x.medidas&&'Medidas: '+x.medidas,x.prazo&&'Prazo: '+x.prazo,x.endereco&&'Endereço: '+x.endereco,(x.midias||[]).length?x.midias.length+' arquivo(s) na conversa':''].filter(Boolean).join('\n'))+'</p>'+
        '<div class="acts"><button type="button" class="btn sm primary" data-action="wa-sol" data-id="'+esc(x.id)+'" data-acao="projeto">Virar projeto</button><button type="button" class="btn sm" data-action="wa-sol" data-id="'+esc(x.id)+'" data-acao="descartar">Descartar</button></div></div>';
    }).join('');
  }
  return h+'</section>';
}
function waConversasHTML(){
  var L=(S.conversas||[]).slice().sort(function(a,b){return String(b.ultimaMsgEm||'').localeCompare(String(a.ultimaMsgEm||''))});
  var ab=S.waAberta&&L.find(function(c){return c.id===S.waAberta});
  if(S.waAberta&&!ab)S.waAberta=null;
  var h='<section class="p-sec"><h3>Conversas <span class="small">'+L.length+'</span></h3>';
  if(!L.length)return h+'<div class="sec-empty">Nenhuma conversa ainda. Quando alguém escrever para o WhatsApp da empresa, aparece aqui.</div></section>';
  h+='<div class="wa-wrap'+(ab?' aberta':'')+'"><div class="wa-lista" role="list">'+L.map(function(c){
    var e=WA_ESTADO[c.estado]||[c.estado||'',''];
    return '<button type="button" class="wa-it" role="listitem" data-action="wa-conv" data-id="'+esc(c.id)+'" aria-current="'+(ab&&ab.id===c.id)+'"><b><span>'+esc(waNome(c))+'</span><small class="badge '+e[1]+'">'+esc(e[0])+(c.naoLidas&&c.estado!=='encerrada'?' · '+c.naoLidas:'')+'</small></b><span>'+esc(c.previa||'')+'</span><span>'+esc(waQuando(c.ultimaMsgEm))+'</span></button>';
  }).join('')+'</div>';
  h+='<div class="wa-conv">'+(ab?waConversaHTML(ab):'<div class="sec-empty">Escolha uma conversa.</div>')+'</div></div>';
  return h+'</section>';
}
function waConversaHTML(c){
  var k=waContato(c),e=WA_ESTADO[c.estado]||[c.estado||'',''],d=(S.waMsgs||{})[c.id];
  var bt=function(est,t,cls){return '<button type="button" class="btn sm'+(cls?' '+cls:'')+'" data-action="wa-estado" data-id="'+esc(c.id)+'" data-e="'+est+'">'+t+'</button>'};
  var h='<div class="wa-cab"><div><button type="button" class="btn sm wa-volta" data-action="wa-voltar" aria-label="Voltar para a lista">‹</button> <b>'+esc(waNome(c))+'</b> <span class="small muted">'+esc(waFone(c.numero))+(k.tipo==='equipe'?' · equipe':k.tipo==='cliente'?' · cliente':' · número novo')+'</span> <span class="badge '+e[1]+'">'+esc(e[0])+'</span></div><div class="actions" style="margin:0">'+
    (c.estado==='ia'?bt('humano','Assumir','primary'):'')+(c.estado!=='ia'&&temModulo('atendente')?bt('ia','Devolver à atendente'):'')+(c.estado!=='encerrada'?bt('encerrada','Encerrar'):'')+'</div></div>';
  if(c.estado==='humano'&&c.passadaMotivo)h+='<p class="small" style="margin:0 0 6px"><span class="badge warn">Com a equipe</span> '+esc(c.passadaMotivo)+'</p>';
  h+=waGravouHTML(c,k);
  h+='<div class="wa-msgs" id="wa-msgs">'+(!d?'<div class="loading">Carregando…</div>':d.erro?'<div class="sec-empty">'+esc(d.erro)+'</div>':d.mensagens.length?d.mensagens.map(waMsgHTML).join(''):'<div class="sec-empty">Sem mensagens guardadas.</div>')+'</div>';
  var aberta=d&&d.janelaAberta;
  h+='<div class="wa-resp"><textarea id="wa-resp" rows="2" maxlength="4000" placeholder="'+(d&&!aberta?'Passaram 24 h desde a última mensagem da pessoa: o WhatsApp só entrega modelo aprovado.':'Responder pelo app (a conversa passa para você)')+'" aria-label="Resposta"'+(d&&!aberta?' disabled':'')+'>'+esc((S.waRasc||{})[c.id]||'')+'</textarea><button type="button" class="btn primary" data-action="wa-enviar" data-id="'+esc(c.id)+'"'+(d&&!aberta?' disabled':'')+'>Enviar</button></div>';
  return h;
}
// o que a atendente gravou para esta pessoa: cadastro, memória, pedidos e visitas
function waGravouHTML(c,k){
  var L=[],cls=(k.clienteIds||[]).map(function(id){return S.clientes.find(function(x){return x.id===id})}).filter(Boolean);
  if(cls.length)L.push('<b>Cadastro:</b> '+cls.map(function(x){return '<a href="#" data-action="abrir-cliente" data-id="'+esc(x.id)+'">'+esc(x.nome)+'</a>'+(x.origem==='whatsapp'?' (cadastrado pela atendente)':'')}).join(', '));
  if(k.resumo)L.push('<b>Memória:</b> '+esc(k.resumo));
  var so=temModulo('atendente')?(S.solicitacoes||[]).filter(function(x){return x.contatoId===c.contatoId}):[];
  if(so.length)L.push('<b>Pedidos:</b> '+so.map(function(x){return esc(String(x.descricao||'').slice(0,80))+' ('+esc(WA_SOL[x.status]||x.status)+')'}).join('; '));
  var ids={};(k.clienteIds||[]).forEach(function(id){ids[id]=1});
  var vs=(S.compromissos||[]).filter(function(x){return x.tipo==='visita_tecnica'&&(ids[x.clienteId]||x.origemNumero===c.numero)});
  if(vs.length)L.push('<b>Visitas:</b> '+vs.map(function(x){return esc(fmtDate(x.data).slice(0,5)+(x.hora?' '+x.hora:''))+(x.cancelado?' (desmarcada)':'')}).join('; '));
  return L.length?'<div class="wa-grav">'+L.join(' · ')+'</div>':'';
}
function waMsgHTML(m){
  var src=m.midia&&m.midia.arquivo?'/api/whatsapp/midia/'+encodeURIComponent(m.midia.arquivo):'';
  var quem=m.dir==='entrada'?'':m.autor==='ia'||m.autor==='atendente'?'Atendente':m.autor==='questionario'?'Configuração':/^humano:/.test(m.autor)?m.autor.slice(7):m.autor==='sistema'?'Sistema':m.autor;
  var c='';
  if(m.tipo==='imagem')c=m.midiaOk&&src?'<img src="'+src+'" alt="Foto enviada" loading="lazy">':'[foto'+(m.midiaOk===false?' que não baixou':'')+']';
  else if(m.tipo==='audio')c=(m.midiaOk&&src?'<audio controls preload="none" src="'+src+'"></audio>':'[áudio]')+(m.transcricao!=null?'<br><i>'+esc(m.transcricao)+'</i>':m.transcricaoErro?'<br><i>(não deu para transcrever)</i>':'');
  else if(m.tipo==='video')c=m.midiaOk&&src?'<video controls preload="none" src="'+src+'"></video>':'[vídeo]';
  else if(m.tipo==='documento')c=m.midiaOk&&src?'<a href="'+src+'">'+esc(m.midia.nome||'documento')+'</a>':'[documento]';
  if(m.texto&&!(m.tipo==='audio'))c+=(c?'<br>':'')+esc(m.texto);
  if(m.botoes&&m.botoes.length)c+='<br><span class="small muted">[botões: '+esc(m.botoes.join(' | '))+']</span>';
  var st=m.dir==='saida'?(m.status==='read'?' · lida':m.status==='delivered'?' · entregue':m.status==='failed'?' · NÃO ENTREGUE'+(m.erro?' ('+esc(m.erro)+')':''):''):'';
  return '<div class="wa-msg '+(m.dir==='entrada'?'in':'out')+(m.config?' cfg':'')+'"><small>'+esc((quem?quem+' · ':'')+waQuando(m.em))+st+(m.config?' · configuração':'')+'</small>'+(c||'—')+'</div>';
}
function waCarregar(id){
  if(!window.KlNet||!window.KlNet.api)return;
  var c=(S.conversas||[]).find(function(x){return x.id===id});
  S.waMsgs=S.waMsgs||{};S.waVer=S.waVer||{};S.waVer[id]=waVersao(c);
  // só marca como lida com a tela à vista (aba do navegador em segundo plano não "lê")
  var lida=document.visibilityState!=='hidden';
  window.KlNet.api('GET','/api/whatsapp/conversa?id='+encodeURIComponent(id)+(lida?'&lida=1':'')).then(function(r){
    S.waMsgs[id]=r.status===200&&r.json?r.json:{erro:(r.json&&r.json.mensagem)||'Não consegui abrir a conversa.',mensagens:[]};
    if(S.tab==='whatsapp'&&S.waAberta===id){S.waRolar=true;waMsgsAgora(id)}
  },function(){S.waMsgs[id]={erro:'Sem conexão com o servidor.',mensagens:[]};if(S.tab==='whatsapp')renderContent()});
}
// depois de desenhar: mensagem nova na conversa aberta recarrega; a lista de mensagens desce até o fim
function waVersao(c){return c?(c.ultimaMsgEm||'')+'|'+(c.msgsEm||''):''}
// mensagens recarregadas: com alguém escrevendo na caixa, troca só a lista de mensagens (não redesenha por baixo)
function waMsgsAgora(id){
  var ae=document.activeElement,b=$('#wa-msgs'),d=S.waMsgs[id];
  if(b&&ae&&ae.id==='wa-resp'&&d&&!d.erro){b.innerHTML=d.mensagens.map(waMsgHTML).join('');b.scrollTop=b.scrollHeight;S.waRolar=false;return}
  renderContent();
}
function waDepois(){
  var id=S.waAberta,c=id&&(S.conversas||[]).find(function(x){return x.id===id});
  if(c&&S.waVer&&S.waVer[id]!==waVersao(c))waCarregar(id);
  var b=$('#wa-msgs');if(b&&S.waRolar!==false){b.scrollTop=b.scrollHeight;S.waRolar=false}
  // celular: ao abrir a conversa, a página sobe até ela
  if(S.waTopo){S.waTopo=false;var cv=document.querySelector('.wa-conv');if(cv&&window.innerWidth<=760)cv.scrollIntoView({block:'start'})}
  var t=$('#wa-resp');
  if(t&&!t.oninput){
    t.oninput=function(){S.waRasc=S.waRasc||{};S.waRasc[id]=t.value};
    // saiu da caixa: desenha o que ficou guardado enquanto ela escrevia (depois do clique, para não engolir o "Enviar")
    t.onblur=function(){setTimeout(function(){if(S.waSujo&&S.tab==='whatsapp'&&!waMouse)renderContent()},300)};
  }
}
var waMouse=false;
document.addEventListener('pointerdown',function(){waMouse=true},true);
document.addEventListener('pointerup',function(){setTimeout(function(){waMouse=false;if(S.waSujo&&S.tab==='whatsapp'){var ae=document.activeElement;if(!(ae&&$('#content').contains(ae)&&/^(TEXTAREA|INPUT)$/.test(ae.tagName)))renderContent()}},350)},true);
function waEstado(el){
  el.disabled=true;
  cobrApi('POST','/api/whatsapp/conversa/estado',{id:el.dataset.id,estado:el.dataset.e}).then(function(r){
    el.disabled=false;if(r){toast({humano:'Conversa assumida: a atendente para de responder.',ia:'Conversa devolvida à atendente.',encerrada:'Conversa encerrada. Se a pessoa escrever de novo, ela reabre.'}[el.dataset.e]);window.KlNet.agora()}
  });
}
function waEnviar(el){
  var id=el.dataset.id,t=$('#wa-resp'),tx=t?t.value.trim():'';
  if(!tx){toast('Escreva a mensagem.');return}
  el.disabled=true;
  cobrApi('POST','/api/whatsapp/responder',{id:id,texto:tx}).then(function(r){
    el.disabled=false;if(!r)return;
    if(S.waRasc)delete S.waRasc[id];if(t){t.value='';t.blur()}
    toast('Mensagem enviada.');waCarregar(id);window.KlNet.agora();
  });
}
function waDecidir(el){
  var id=el.dataset.id,op=el.dataset.op,body={id:id,opcao:op};
  if(op==='outra'){
    var d=$('#wa-od-'+id),hr=$('#wa-oh-'+id);
    if(!d||!d.value||!hr||!hr.value){toast('Escolha o dia e o horário.');return}
    body.proposta={data:d.value,hora:hr.value};
  }
  el.disabled=true;
  cobrApi('POST','/api/whatsapp/aprovacao',body).then(function(r){
    el.disabled=false;if(r){S.waOutra=null;toast(r.mensagem||'Feito.',/Atenção|não consegui/i.test(r.mensagem||''));window.KlNet.agora()}
  });
}
function waSolicitacao(el){
  el.disabled=true;
  cobrApi('POST','/api/whatsapp/solicitacao',{id:el.dataset.id,acao:el.dataset.acao}).then(function(r){
    el.disabled=false;if(r){toast(el.dataset.acao==='projeto'?'Projeto criado na etapa orçamento.':'Pedido descartado.');window.KlNet.agora()}
  });
}
function waAtDesligar(el){
  el.disabled=true;
  cobrApi('POST','/api/whatsapp/config',{atendente:{ligada:false}}).then(function(r){el.disabled=false;if(r){waApiPreenche(r);toast('Atendente desligada. As conversas ficam com a equipe.')}});
}
