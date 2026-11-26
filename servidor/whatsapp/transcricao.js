'use strict';
/*
 * Transcrição dos áudios do WhatsApp (pergunta P10 do plano: transcrever). A API do Claude não recebe áudio, então a
 * transcrição usa um serviço à parte. Escolha do plano: a API de transcrição da OpenAI, modelo gpt-4o-mini-transcribe
 * (preço a conferir no piloto). Tudo isolado neste arquivo, para trocar de fornecedor sem mexer no resto.
 *
 * Chave: variável KLISTOCCH_TRANSCRICAO_CHAVE da implantação. Sem chave: não transcreve (a atendente pede para a
 * pessoa escrever, ou passa para alguém da equipe ouvir).
 * O áudio vai para esse fornecedor: precisa constar na política de privacidade da empresa.
 */
const crypto = require('crypto');
const { pedir } = require('../provedor-http');
const { ErroCobranca } = require('../cobranca-erro');

const MODELO = 'gpt-4o-mini-transcribe';
const MAX = 25 * 1024 * 1024;

// corpo multipart/form-data montado à mão (sem pacote)
function multipart(campos, arquivo) {
  const limite = '----klistocch' + crypto.randomBytes(12).toString('hex');
  const partes = [];
  for (const [k, v] of Object.entries(campos)) partes.push(Buffer.from('--' + limite + '\r\nContent-Disposition: form-data; name="' + k + '"\r\n\r\n' + v + '\r\n'));
  partes.push(Buffer.from('--' + limite + '\r\nContent-Disposition: form-data; name="file"; filename="' + arquivo.nome + '"\r\nContent-Type: ' + arquivo.mime + '\r\n\r\n'));
  partes.push(arquivo.buffer, Buffer.from('\r\n--' + limite + '--\r\n'));
  return { corpo: Buffer.concat(partes), tipo: 'multipart/form-data; boundary=' + limite };
}

// o: { chave, base (só nos testes) }
function criar(o) {
  const pronto = () => !!o.chave;
  // devolve o texto transcrito (pode ser '')
  async function transcrever(buffer, mime, nome) {
    if (!o.chave) throw new ErroCobranca('sem_chave', 'A transcrição de áudio não está configurada no servidor (KLISTOCCH_TRANSCRICAO_CHAVE).', 503);
    if (!buffer || !buffer.length) return '';
    if (buffer.length > MAX) throw new ErroCobranca('grande', 'Áudio grande demais para transcrever.', 413);
    const m = multipart({ model: MODELO, language: 'pt', response_format: 'json' }, { buffer, mime: String(mime || 'audio/ogg').split(';')[0], nome: nome || 'audio.ogg' });
    // uma tentativa a mais quando o serviço está ocupado ou fora (429, 5xx ou rede)
    for (let t = 1; ; t++) {
      let r;
      try { r = await pedir({ url: (o.base || 'https://api.openai.com') + '/v1/audio/transcriptions', metodo: 'POST', cabecalhos: { authorization: 'Bearer ' + o.chave }, corpo: m.corpo, tipo: m.tipo, tempoMs: 120000, nome: 'o serviço de transcrição' }); }
      catch (e) { if (t < 2) { await new Promise((ok) => setTimeout(ok, o.esperaMs != null ? o.esperaMs : 3000)); continue; } throw e; }
      if (r.status === 200 && r.json && typeof r.json.text === 'string') return r.json.text.trim().slice(0, 4000);
      if (t < 2 && (r.status === 429 || r.status >= 500)) { await new Promise((ok) => setTimeout(ok, o.esperaMs != null ? o.esperaMs : 3000)); continue; }
      throw new ErroCobranca('transcricao', 'A transcrição falhou (' + r.status + ').', 502);
    }
  }
  return { transcrever, pronto };
}

module.exports = { criar, MODELO };
