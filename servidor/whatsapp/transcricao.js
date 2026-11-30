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
// US$ por milhão de tokens (tabela da OpenAI para o gpt-4o-mini-transcribe; conferir no piloto). Cerca de US$ 0,003 por
// minuto de áudio. Sem o uso na resposta: estimativa pelo tamanho (nota de voz do WhatsApp ≈ 120 kB por minuto).
const PRECO = { audio: 3, texto: 1.25, sai: 5 };
const POR_MINUTO = 0.003, BYTES_MINUTO = 120000;
function custo(uso, bytes) {
  if (uso && uso.type === 'tokens') {
    const det = uso.input_token_details || {};
    const audio = det.audio_tokens != null ? det.audio_tokens : (uso.input_tokens || 0), texto = det.text_tokens || 0;
    return (audio * PRECO.audio + texto * PRECO.texto + (uso.output_tokens || 0) * PRECO.sai) / 1e6;
  }
  if (uso && uso.type === 'duration' && uso.seconds > 0) return uso.seconds / 60 * POR_MINUTO;
  return Math.max(bytes / BYTES_MINUTO, 0.1) * POR_MINUTO;
}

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
  // devolve { texto (pode ser ''), usd }
  async function transcrever(buffer, mime, nome) {
    if (!o.chave) throw new ErroCobranca('sem_chave', 'A transcrição de áudio não está configurada no servidor (KLISTOCCH_TRANSCRICAO_CHAVE).', 503);
    if (!buffer || !buffer.length) return { texto: '', usd: 0 };
    if (buffer.length > MAX) throw new ErroCobranca('grande', 'Áudio grande demais para transcrever.', 413);
    const m = multipart({ model: MODELO, language: 'pt', response_format: 'json' }, { buffer, mime: String(mime || 'audio/ogg').split(';')[0], nome: nome || 'audio.ogg' });
    // uma tentativa a mais quando o serviço está ocupado ou fora (429, 5xx ou rede)
    for (let t = 1; ; t++) {
      let r;
      try { r = await pedir({ url: (o.base || 'https://api.openai.com') + '/v1/audio/transcriptions', metodo: 'POST', cabecalhos: { authorization: 'Bearer ' + o.chave }, corpo: m.corpo, tipo: m.tipo, tempoMs: 120000, nome: 'o serviço de transcrição' }); }
      catch (e) { if (t < 2) { await new Promise((ok) => setTimeout(ok, o.esperaMs != null ? o.esperaMs : 3000)); continue; } throw e; }
      if (r.status === 200 && r.json && typeof r.json.text === 'string') return { texto: r.json.text.trim().slice(0, 4000), usd: custo(r.json.usage, buffer.length) };
      if (t < 2 && (r.status === 429 || r.status >= 500)) { await new Promise((ok) => setTimeout(ok, o.esperaMs != null ? o.esperaMs : 3000)); continue; }
      throw new ErroCobranca('transcricao', 'A transcrição falhou (' + r.status + ').', 502);
    }
  }
  return { transcrever, pronto };
}

module.exports = { criar, MODELO, custo };
