import type { DadosNfe } from '../src/nfe-xml.ts';

const end = { logradouro: 'Rua A', numero: '100', bairro: 'Centro', codMunicipio: '4205407', municipio: 'Florianopolis', uf: 'SC', cep: '88010000' };


export const base: DadosNfe = {
  ambiente: 2, cUF: '42', serie: 1, numero: 123, codigoNumerico: '00000001',
  emissao: '2026-10-27T10:00:00-03:00', naturezaOperacao: 'Venda de producao do estabelecimento',
  tipoOperacao: 1, destinoOperacao: 1, consumidorFinal: 0, presenca: 9, codMunicipioFatoGerador: '4205407',
  versaoAplicativo: 'SGPC 0.1', meioPagamento: '15',
  emitente: { cnpj: '12345678000195', razaoSocial: 'Cervejaria Teste', endereco: end, ie: '255123456', crt: 3 },
  destinatario: { cnpj: '98765432000198', razaoSocial: 'Distribuidora X', endereco: end, indIe: 1, ie: '255987654' },
  itens: [
    { codigo: 'CERV1', descricao: 'Cerveja Pilsen 600ml', ncm: '22030000', cest: '0302100', cfop: '5101', unidade: 'UN', quantidade: 100, valorUnitario: 10,
      lotes: [{ lote: 'L001', quantidade: 100, fabricacao: '2026-10-01', validade: '2027-04-01' }],
      icms: { cst: '10', origem: 0, base: 1000, aliquota: 0.17, valor: 170, modBcSt: 4, mva: 0.4, baseSt: 1400, aliquotaSt: 0.17, valorSt: 68 },
      pis: { cst: '01', base: 830, aliquota: 0.0165, valor: 13.7 }, cofins: { cst: '01', base: 830, aliquota: 0.076, valor: 63.08 } },
    { codigo: 'REF1', gtin: '7891000100103', descricao: 'Refrigerante Cola 2L', ncm: '22021000', cest: '0300100', cfop: '5405', unidade: 'UN', quantidade: 50, valorUnitario: 5.5,
      icms: { cst: '40', origem: 0 }, pis: { cst: '04' }, cofins: { cst: '04' } },
  ],
};


import { spawnSync } from 'node:child_process';
/** Os testes que comparam com o xmllint (C14N e XSD) são pulados, com aviso, onde ele não está instalado. */
export const semXmllint: string | false = spawnSync('xmllint', ['--version']).error ? 'xmllint não instalado (instale o libxml2)' : false;
