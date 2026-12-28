function nfUrl(p){return window.KlNet&&window.KlNet.url?window.KlNet.url(p):p}
function nfApi(m,path,obj){
  if(!window.KlNet||!window.KlNet.api){toast('Recurso indisponível nesta tela.');return Promise.resolve(null)}
  return window.KlNet.api(m,path,obj).then(function(r){
    if(r.status>=200&&r.status<300)return r.json;
    toast((r.json&&r.json.mensagem)||(r.status===403?'Isso não pode ser feito daqui.':'A SEFAZ ou o servidor não responderam. Tente de novo.'),true);return null;
  },function(){toast('Sem conexão com o servidor. Tente de novo quando a internet voltar.');return null});
}
function nfLinhaNota(n){
  var acoes='';
  if(n.status==='autorizada'||n.status==='cancelada')acoes+='<button type="button" class="btn sm" data-action="nf-danfe" data-ch="'+esc(n.id)+'">DANFE</button><button type="button" class="btn sm" data-action="nf-xml" data-ch="'+esc(n.id)+'">Baixar XML</button>';
  if(n.status==='autorizada')acoes+='<button type="button" class="btn sm" data-action="nf-mostra" data-alvo="nf-cce">Carta de correção</button><button type="button" class="btn sm" data-action="nf-mostra" data-alvo="nf-canc">Cancelar nota</button>';
  if(n.status==='enviando')acoes+='<button type="button" class="btn sm" data-action="nf-consultar" data-ch="'+esc(n.id)+'">'+(n.provedor?'Consultar no provedor':'Ver o que fazer')+'</button>';
  var ev=(n.eventos||[]).map(function(e){return '<li>'+(e.tipo==='cancelamento'?'Cancelada':'Carta de correção '+e.sequencia)+' em '+new Date(e.em).toLocaleString('pt-BR')+(e.correcao?': '+esc(e.correcao):'')+(e.justificativa?': '+esc(e.justificativa):'')+'</li>'}).join('');
  return '<div class="banner" style="display:block"><div><b>NF-e nº '+esc(n.numero)+' série '+esc(n.serie)+'</b> '+badge(NF_CLS[n.status]||'neutral',NF_ST[n.status]||n.status)+(n.ambiente===2?' '+badge('warn','Homologação'):'')+
    ' <span class="small muted">'+money(n.valor)+(n.emitidaEm?' · '+fmtDate(n.emitidaEm.slice(0,10)):'')+(n.protocolo?' · protocolo '+esc(n.protocolo):'')+'</span></div>'+
    (n.status!=='autorizada'&&(n.cStat||(n.status==='rejeitada'&&n.xMotivo))?'<div class="small" style="margin-top:6px">'+(n.cStat?'SEFAZ '+esc(n.cStat)+': ':'')+esc(n.xMotivo||'')+(n.dica?'<br><b>O que fazer:</b> '+esc(n.dica):'')+'</div>':'')+
    (n.faltaXml?'<div class="small" style="margin-top:6px">O XML autorizado ainda não veio do provedor; o Klistocch tenta baixar de novo sozinho.</div>':'')+
    (n.status==='enviando'&&!n.cStat?'<div class="small" style="margin-top:6px">'+esc(n.xMotivo||'Aguardando a resposta da SEFAZ.')+'</div>':'')+
    (ev?'<ul class="small" style="margin:6px 0 0 18px;padding:0">'+ev+'</ul>':'')+
    (acoes?'<div class="card-actions" style="margin-top:8px">'+acoes+'</div>':'')+
    (n.status==='autorizada'?'<div id="nf-cce" hidden style="margin-top:8px">'+fld('nf-cce-t','O que corrigir (mínimo 15 letras)','<textarea id="nf-cce-t" rows="2" maxlength="1000"></textarea>','A carta de correção não muda valores, impostos, quantidade, cliente nem datas.')+
      '<button type="button" class="btn sm primary" data-action="nf-cce" data-ch="'+esc(n.id)+'">Enviar carta de correção</button></div>'+
      '<div id="nf-canc" hidden style="margin-top:8px">'+fld('nf-canc-t','Motivo do cancelamento (mínimo 15 letras)','<textarea id="nf-canc-t" rows="2" maxlength="255"></textarea>','O cancelamento vale em até 24 horas da autorização (confirme o prazo com o contador).')+
      '<button type="button" class="btn sm" style="color:var(--bad)" data-action="nf-cancelar" data-ch="'+esc(n.id)+'">Cancelar a NF-e nº '+esc(n.numero)+'</button></div>':'')+'</div>';
}
function modalNota(pid){
  var p=projById(pid);if(!p)return;
  openModal('<h2>Nota fiscal</h2><p class="lead">'+esc(p.nome)+' · '+esc(nomeCliente(p.clienteId))+'</p><div id="nf-corpo"><div class="loading">Carregando…</div></div>');
  nfApi('POST','/api/fiscal/rascunho',{projetoId:pid}).then(function(r){if(r)nfDesenha(pid,r);else{var c=$('#nf-corpo');if(c)c.innerHTML='<p class="muted small">Não foi possível montar a nota.</p><div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Fechar</button></div>'}});
}
function nfDesenha(pid,r){
  var c=$('#nf-corpo');if(!c)return;
  var L=notasDoProjeto(pid),aberta=L.find(function(x){return x.status==='autorizada'||x.status==='enviando'});
  var h=L.map(nfLinhaNota).join('');
  if(aberta&&aberta.status==='enviando'){
    h+='<p class="hint">'+(aberta.provedor?'O provedor ainda não confirmou esta nota; o Klistocch confere sozinho a cada minuto. "Enviar de novo" primeiro pergunta ao provedor e só reenvia a mesma nota (mesmo número) se ela não tiver chegado.':'Esta nota foi enviada pelo modo antigo (direto na SEFAZ) e ficou sem resposta. Veja a chave no portal da NF-e: se estiver autorizada, use "Importar XML autorizado"; se não, inutilize o número e emita de novo.')+'</p>'+
      '<div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Fechar</button><button type="button" class="btn primary" data-action="nf-emitir" data-id="'+esc(pid)+'">Enviar de novo</button></div>';
    c.innerHTML=h;return;
  }
  if(aberta){c.innerHTML=h+'<div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Fechar</button></div>';return}
  var d=r.destinatario,en=d.endereco,L2=r.itens&&r.itens.length?r.itens:[{descricao:r.item.descricao,ncm:r.item.ncm,quantidade:1,valorUnitario:r.item.valor}];
  var lin=r.linha,cf=r.cfop||{cfop:r.item.cfop,motivo:''},tot=r.totais||{};
  var IND={1:'contribuinte (IE '+esc(d.ie||'')+')',2:'isento de IE',9:'não contribuinte'};
  if(r.problemas.length)h+='<div class="banner warn" style="display:block"><b>Antes de emitir:</b><ul style="margin:4px 0 0 18px;padding:0">'+r.problemas.map(function(x){return '<li>'+esc(x)+'</li>'}).join('')+'</ul></div>';
  h+=r.avisos.map(function(x){return '<div class="banner">'+esc(x)+'</div>'}).join('');
  h+='<form data-form="nota" data-id="'+esc(pid)+'">'+
    '<div class="two"><div><div class="small muted">Emitente</div><div><b>'+esc(r.emitente.razaoSocial||'—')+'</b><br><span class="small">CNPJ '+esc(fmtDoc(r.emitente.cnpj||''))+' · IE '+esc(r.emitente.ie||'—')+'</span></div></div>'+
    '<div><div class="small muted">Cliente</div><div><b>'+esc(d.nome)+'</b><br><span class="small">'+(d.tipo==='PJ'?'CNPJ ':'CPF ')+esc(fmtDoc(d.documento||''))+' · '+(IND[d.indIe]||'')+(d.indFinal===0?' · compra para revenda':' · consumidor final')+'<br>'+esc([en.logradouro,en.numero].filter(Boolean).join(', '))+' · '+esc(en.bairro)+' · '+esc(en.municipio)+'/'+esc(en.uf)+'</span></div></div></div>'+
    fld('nf-cmun','Código IBGE da cidade do cliente','<input id="nf-cmun" name="codMunicipio" type="text" inputmode="numeric" maxlength="7" value="'+esc(en.codMunicipio)+'">','7 números ("Buscar CEP" no cadastro do cliente preenche). Fica guardado no cadastro do cliente.')+
    ((r.operacoes||[]).length>1?fld('nf-op','Operação fiscal','<select id="nf-op" name="operacaoId">'+r.operacoes.map(function(o){return opt(o.id,o.nome+(o.padrao?' (padrão)':''),r.operacao&&r.operacao.id===o.id)}).join('')+'</select>','Muda a natureza da operação e os CFOP (Configurações → Nota fiscal eletrônica → Operações fiscais e impostos).'):'')+
    (r.operacao&&r.operacao.sinal?'<div class="fc-chk s-'+r.operacao.sinal+'"><span class="fc-sinal s-'+r.operacao.sinal+'"></span>Operação <b>'+esc(r.operacao.nome)+'</b>: '+esc(FC_SINAL[r.operacao.sinal]||'')+(r.operacao.sinal==='vermelho'?' (o que falta está em "Antes de emitir")':'')+'.'+(r.operacao.observacao?'<div class="small">'+esc(r.operacao.observacao)+'</div>':'')+((r.operacao.avisos||[]).length?'<ul>'+r.operacao.avisos.map(function(x){return '<li>'+esc(x)+'</li>'}).join('')+'</ul>':'')+'</div>':'')+
    '<h3 style="margin:14px 0 6px">Itens</h3><div class="tbl-wrap"><table class="tbl tbl-ed"><thead><tr><th>Descrição</th><th>NCM</th><th class="r">Qtd.</th><th class="r">Valor unitário (R$)</th><th></th></tr></thead><tbody id="nf-its">'+L2.map(function(x,i){return nfItRow(x,i)}).join('')+'</tbody></table></div>'+
    '<div class="card-actions"><button type="button" class="btn sm" data-action="nf-it-add">+ Item</button></div>'+
    (segDoProjeto(projById(pid))==='estofaria'?'<p class="hint">Estofado: NCM padrão de Configurações → Nota fiscal eletrônica (sugestão 9401.61.00, armação de madeira; 9401.71.00 armação de metal; 9401.41.00 sofá-cama). Para dividir o pedido, acrescente itens: a soma vira o valor da nota.</p>':
    '<p class="hint">9403.40.00 cozinha · 9403.50.00 dormitório · 9403.60.00 demais. Para dividir o projeto (cozinha, dormitório…), acrescente itens: a soma vira o valor da nota.</p>')+
    '<div class="two">'+fld('nf-desc-v','Desconto na nota (R$)','<input id="nf-desc-v" name="desconto" type="number" min="0" step="0.01" inputmode="decimal" value="'+esc(r.desconto||'')+'">')+fld('nf-frete','Frete cobrado na nota (R$)','<input id="nf-frete" name="frete" type="number" min="0" step="0.01" inputmode="decimal" value="'+esc(r.frete||'')+'">','Divididos entre os itens pelo valor de cada um; o último fica com os centavos que sobram.')+'</div>'+
    '<div class="two">'+fld('nf-cfop','CFOP','<input id="nf-cfop" name="cfop" type="text" inputmode="numeric" maxlength="4" data-auto="'+esc(cf.automatico||cf.cfop||'')+'" value="'+esc(cf.cfop||'')+'">',esc(cf.motivo||''))+
    fld('nf-csosn','Impostos (regra da tabela)','<input id="nf-csosn" type="text" value="'+esc(lin?'CSOSN '+lin.csosn+(lin.csosn==='101'?' · crédito '+String(lin.creditoAliq).replace('.',',')+'%':'')+' · PIS/COFINS '+lin.pisCofinsCst:'Sem regra vigente')+'" disabled>',lin?'Linha "'+esc(lin.nome||lin.id)+'". Mude em Configurações → Nota fiscal eletrônica → Operações fiscais e impostos.':'Cadastre uma regra em Configurações → Nota fiscal eletrônica → Operações fiscais e impostos.')+'</div>'+
    '<div class="banner" style="display:block"><b>Valor da nota: '+money(tot.valorNota||0)+'</b>'+(tot.desconto||tot.frete?' <span class="small">(produtos '+money(tot.produtos)+(tot.desconto?' − desconto '+money(tot.desconto):'')+(tot.frete?' + frete '+money(tot.frete):'')+')</span>':'')+
      '<details style="margin-top:6px"><summary class="small">Como o CFOP e os impostos foram calculados</summary><ul class="small" style="margin:6px 0 0 18px;padding:0">'+(r.explicacao||[]).map(function(x){return '<li>'+esc(x)+'</li>'}).join('')+'</ul></details>'+
      '<div class="card-actions" style="margin-top:6px"><button type="button" class="btn sm" data-action="nf-recalc">Atualizar cálculo</button></div></div>'+
    '<h3 style="margin:14px 0 6px">Pagamento</h3>'+fld('nf-meio','Meio de pagamento','<select id="nf-meio" name="meioPagamento">'+Object.keys(r.meios).map(function(k){return opt(k,r.meios[k],k===r.meioPagamento)}).join('')+'</select>')+
    (r.parcelas.length?'<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Duplicata</th><th>Vencimento</th><th class="r">Valor</th></tr></thead><tbody>'+r.parcelas.map(function(x){return '<tr><td>'+String(x.numero).padStart(3,'0')+' · '+esc(x.tipo)+(x.paga?' (paga)':'')+'</td><td>'+fmtDate(x.vencimento)+'</td><td class="r num">'+money(x.valor)+'</td></tr>'}).join('')+'</tbody></table></div><p class="hint">As parcelas vão na nota como duplicatas. A nota registra a cobrança; a baixa do boleto não muda a nota.</p>':'<p class="hint">Sem parcelas: a nota sai à vista.</p>')+
    fld('nf-inf','Informações complementares','<textarea id="nf-inf" name="informacoesComplementares" rows="2" maxlength="5000">'+esc(r.informacoesComplementares)+'</textarea>',r.textoObrigatorio?'Vai na frente, obrigatório'+(r.textoCredito?' (crédito do CSOSN 101 e Simples)':' (Simples Nacional)')+': '+esc(r.textoObrigatorio)+' Seu texto pode ter até '+esc(r.limiteLivre)+' caracteres.':(r.textoCredito?'Vai junto, obrigatório no CSOSN 101: '+esc(r.textoCredito):''))+
    '<p class="hint">NF-e '+(r.ambiente===2?'de <b>homologação (teste, sem valor fiscal)</b>':'de <b>produção</b>')+' · série '+esc(r.serie)+' · número '+esc(r.proximoNumero)+'. CFOP, CSOSN, NCM e textos vêm das tabelas de Configurações: confirme com o contador.</p>'+
    '<div class="actions"><span class="sp"></span><button type="button" class="btn" data-action="close-modal">Fechar</button>'+(r.problemas.length?'':'<button class="btn primary" type="submit">Emitir NF-e</button>')+'</div></form>'+
    (r.provedor==='focus'?'<p class="hint" style="margin-top:10px">Já emitiu a nota deste projeto em outro sistema? <button type="button" class="btn sm" data-action="nf-imp">Importar XML autorizado</button> (pela Focus NFe: depois dá para cancelar ou corrigir por aqui).<input type="file" id="nf-imp-in" data-p="'+esc(pid)+'" accept=".xml,application/xml,text/xml" hidden></p>':'');
  c.innerHTML=h;
}
function nfItRow(x,i){
  return '<tr class="nf-it"><td><input class="nf-i-desc" type="text" maxlength="120" aria-label="Descrição do item '+(i+1)+'" value="'+esc(x.descricao||'')+'"></td>'+
    '<td><input class="nf-i-ncm" type="text" inputmode="numeric" maxlength="10" aria-label="NCM" value="'+esc(x.ncm||'')+'" style="width:9em"></td>'+
    '<td class="r"><input class="nf-i-qtd" type="number" min="0" step="any" inputmode="decimal" aria-label="Quantidade" value="'+esc(x.quantidade==null?1:x.quantidade)+'" style="width:5em"></td>'+
    '<td class="r"><input class="nf-i-val" type="number" min="0.01" step="0.01" inputmode="decimal" aria-label="Valor unitário" value="'+esc(x.valorUnitario==null?'':x.valorUnitario)+'" style="width:8em"></td>'+
    '<td><button type="button" class="btn sm" data-action="nf-it-del" aria-label="Tirar o item">×</button></td></tr>';
}
function nfAjustes(f){
  var fd=formObj(f),g=function(n){return String(fd.get(n)==null?'':fd.get(n)).trim()};
  var rows=Array.prototype.slice.call(f.querySelectorAll('tr.nf-it')).map(function(tr){var v=function(c){var e=tr.querySelector(c);return e?e.value.trim():''};return {descricao:v('.nf-i-desc'),ncm:v('.nf-i-ncm').replace(/\D/g,''),quantidade:num(v('.nf-i-qtd')),valorUnitario:num(v('.nf-i-val'))}});
  var cfE=f.querySelector('#nf-cfop'),cf=g('cfop').replace(/\D/g,''),auto=cfE?cfE.dataset.auto:'';
  var a={destinatario:{codMunicipio:g('codMunicipio').replace(/\D/g,'')},meioPagamento:g('meioPagamento'),informacoesComplementares:g('informacoesComplementares'),desconto:num(g('desconto')),frete:num(g('frete'))};
  if(g('operacaoId'))a.operacaoId=g('operacaoId');
  // um item: o caminho de sempre (item); mais de um: a lista. CFOP só vai quando foi trocado à mão.
  if(rows.length===1&&(rows[0].quantidade==null||rows[0].quantidade===1))a.item={descricao:rows[0].descricao,ncm:rows[0].ncm,valor:rows[0].valorUnitario,cfop:cf&&cf!==auto?cf:''};
  else{a.itens=rows;a.item={cfop:cf&&cf!==auto?cf:''}}
  return a;
}
function nfRecalc(){
  var f=document.querySelector('form[data-form="nota"]');if(!f)return;
  var pid=f.dataset.id;
  nfApi('POST','/api/fiscal/rascunho',{projetoId:pid,ajustes:nfAjustes(f)}).then(function(r){if(r)nfDesenha(pid,r)});
}
function nfImportar(pid,arq){
  if(arq.size>2*1024*1024){toast('Arquivo grande demais para um XML de NF-e.');return}
  var rd=new FileReader();
  rd.onload=function(){
    var b=new Uint8Array(rd.result),bin='';for(var i=0;i<b.length;i++)bin+=String.fromCharCode(b[i]);
    nfApi('POST','/api/fiscal/importar',{projetoId:pid,xmlB64:btoa(bin)}).then(function(n){if(n){toast('NF-e nº '+n.numero+' importada.');nfGuarda(n);if($('#nf-corpo'))modalNota(pid)}});
  };
  rd.readAsArrayBuffer(arq);
}
async function subNota(f){
  var pid=f.dataset.id;
  var n=await nfApi('POST','/api/fiscal/emitir',{projetoId:pid,ajustes:nfAjustes(f)});
  if(!n)return false;
  nfResultado(n);nfGuarda(n);
  if($('#nf-corpo'))modalNota(pid);
  return false;
}
function nfResultado(n){
  if(n.status==='autorizada')toast('NF-e nº '+n.numero+' autorizada.');
  else if(n.status==='enviando')toast(n.provedor?'O provedor ainda está processando. O Klistocch confere sozinho a cada minuto.':'Nota do modo antigo sem resposta: veja a chave no portal da NF-e e importe o XML autorizado, ou inutilize o número.',true);
  else toast('SEFAZ '+(n.cStat||'')+': '+(n.xMotivo||NF_ST[n.status]||'')+(n.dica?' — '+n.dica:''),true);
}
function nfAcao(a,el){
  var ch=el.dataset.ch,pid=(S.notasFiscais||[]).filter(function(n){return n.id===ch}).map(function(n){return n.projetoId})[0];
  var depois=function(n){if(!n)return;nfGuarda(n);if(pid&&$('#nf-corpo'))modalNota(pid)};
  if(a==='nf-danfe'){if(window.KlNet&&window.KlNet.danfe)return window.KlNet.danfe(ch);window.open(nfUrl('/api/fiscal/danfe/'+ch),'_blank','noopener');return}
  if(a==='nf-xml'){if(window.KlNet&&window.KlNet.danfe)return toast('Na demonstração o XML não é gerado.');var l=document.createElement('a');l.href=nfUrl('/api/fiscal/xml/'+ch);l.download='NFe'+ch+'.xml';document.body.appendChild(l);l.click();l.remove();return}
  if(a==='nf-mostra'){var b=$('#'+el.dataset.alvo);if(b){b.hidden=!b.hidden;var t=b.querySelector('textarea');if(t&&!b.hidden)t.focus()}return}
  el.disabled=true;
  if(a==='nf-consultar')return nfApi('POST','/api/fiscal/consultar',{chave:ch}).then(function(n){el.disabled=false;if(n){nfResultado(n);depois(n)}});
  if(a==='nf-cce')return nfApi('POST','/api/fiscal/cce',{chave:ch,correcao:($('#nf-cce-t')||{}).value||''}).then(function(n){el.disabled=false;if(n){toast('Carta de correção registrada.');depois(n)}});
  if(a==='nf-cancelar')return nfApi('POST','/api/fiscal/cancelar',{chave:ch,justificativa:($('#nf-canc-t')||{}).value||''}).then(function(n){el.disabled=false;if(n){toast('NF-e cancelada.');depois(n)}});
  if(a==='nf-emitir'){var pe=el.dataset.id;return nfApi('POST','/api/fiscal/emitir',{projetoId:pe}).then(function(n){el.disabled=false;if(n){nfResultado(n);nfGuarda(n);if($('#nf-corpo'))modalNota(pe)}})}
}
