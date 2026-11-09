# Klistocch · gestão da marcenaria

- `web/` — o sistema (tela do escritório, no navegador do PC) e a camada que grava no servidor e guarda fotos sem internet (`shim.js`).
- `servidor/` — servidor Node (sem dependências).
- `nuvem/` — Docker Compose + Caddy (HTTPS) para rodar na nuvem.
- `app/`, `launcher/`, `instalador/` — app Android e instalador do Windows **antigos**: ficam só como histórico. Não são mais gerados (sem APK e sem instalador novos).

**Onde roda**: na Oracle Cloud (Ampere, ARM64), em `https://klistocch.marceneiro.app`, com login por usuário e senha e backup diário cifrado em R2/S3. Passo a passo (inclusive o firewall da Oracle) em [`nuvem/LEIA-ME.md`](nuvem/LEIA-ME.md).

**Escritório**: abre `https://klistocch.marceneiro.app` no navegador e entra com usuário e senha.

**Marceneiros**: abrem o link `https://klistocch.marceneiro.app/?campo` no celular (Chrome ou Safari), digitam a chave de 12 números (Configurações → Acesso) e tocam em "Adicionar à tela inicial". Funciona sem internet na obra; o que fizerem segue quando a internet voltar.

**Atualizar**: no servidor, `cd nuvem && git pull && docker compose up -d --build`. Não há página de versões nem arquivo para baixar; os celulares pegam a tela nova sozinhos na próxima abertura com internet. Voltar uma versão: `git checkout <versão anterior> && docker compose up -d --build`.

**Nota fiscal**: a NF-e sai por um provedor (Focus NFe ou Nuvem Fiscal) ou direto na SEFAZ. Impostos do Simples (tabela com vigência, CFOP 5101/6101/6107, CSOSN 101/102), como funciona e o que confirmar na homologação: [`docs/EMISSAO-POR-API.md`](docs/EMISSAO-POR-API.md).

Testes (rodam no CI em ARM64, `ubuntu-24.04-arm`): `node tools/fumaca.js servidor`, `teste-dados.js`, `teste-nuvem.js`, `teste-campo-pwa.js`, `teste-emissao-api.js`, `teste-nfe.js`, `teste-financeiro.js`, `teste-fiscal-regras.js` e `(cd servidor/fiscal && npm test)`; a imagem Docker (`linux/arm64`) é testada por `tools/fumaca-nuvem.sh`.
