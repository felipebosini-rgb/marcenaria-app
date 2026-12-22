# Marcenaria App · gestão para marcenarias

Sistema de gestão para marcenarias de móveis planejados: clientes, projetos, agenda da fábrica, materiais com preço pelas notas de compra, custo pelo OpenCutList (SketchUp), financeiro, boleto, NF-e de venda pelo provedor, avisos por WhatsApp e o modo "campo" no celular do marceneiro (funciona sem internet).

Nasceu do Klistocch (github.com/felipebosini-rgb/klistocch), o sistema da Klistocch Móveis Planejados, e herda o histórico dele. O Klistocch continua sendo o sistema em produção da Klistocch; este repositório é a versão geral, para qualquer marcenaria. A generalização vem em etapas (cadastro da empresa e da marca, NF-e para qualquer estado, nome do produto); enquanto isso ainda aparecem nomes da Klistocch no código e na tela.

- `web/` — a tela do escritório (navegador do PC) e a camada que grava no servidor e guarda fotos sem internet (`shim.js`).
- `servidor/` — servidor Node (sem dependências); `servidor/fiscal/` é o motor fiscal (TypeScript, Node ≥ 22.18).
- `nuvem/` — Docker Compose + Caddy (HTTPS) para rodar na nuvem. Passo a passo em [`nuvem/LEIA-ME.md`](nuvem/LEIA-ME.md).
- `tools/` — testes e ferramentas (inclusive `tools/demo.js`, que gera a demonstração em `demo/`).
- `docs/` — planos herdados do Klistocch: fiscal e financeiro, emissão por API e o desenho multiempresa (`PROJETO-FINANCEIRO-MULTIEMPRESA.md`).
- `CLAUDE.md` e `.claude/` — regras do projeto, comandos de teste e papéis da equipe.

**Nota fiscal**: a NF-e sai sempre por um provedor (Focus NFe ou Nuvem Fiscal), para empresa de qualquer UF. Impostos do Simples, como funciona e o que confirmar na homologação: [`docs/EMISSAO-POR-API.md`](docs/EMISSAO-POR-API.md).

**Novidades do sistema**: ao entrar, cada pessoa vê uma vez, numa caixa, o que melhorou ou foi corrigido desde a última vez. **A cada PR com melhoria ou correção que alguém vá notar, acrescente uma entrada** em [`servidor/novidades-sistema-lista.js`](servidor/novidades-sistema-lista.js) (instruções no topo do arquivo; `node tools/teste-novidades-sistema.js` confere a lista). Mudança só de bastidor não entra.

Testes (feitos para o CI em ARM64, `ubuntu-24.04-arm`; enquanto ele estiver parado, rodam localmente, ver `CLAUDE.md`): a lista completa está em [`.github/workflows/testes.yml`](.github/workflows/testes.yml); a imagem Docker (`linux/arm64`) é testada por `tools/fumaca-nuvem.sh`.

## Licença

Código proprietário: todos os direitos reservados. Se o repositório estiver público, é só para consulta. Veja [LICENSE](LICENSE).
