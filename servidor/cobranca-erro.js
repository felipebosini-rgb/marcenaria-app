'use strict';
// erro de cobrança com código estável, que o servidor traduz em resposta HTTP
class ErroCobranca extends Error {
  constructor(codigo, mensagem, status) {
    super(mensagem);
    this.codigo = codigo;
    this.status = status || 502;
  }
}
module.exports = { ErroCobranca };
