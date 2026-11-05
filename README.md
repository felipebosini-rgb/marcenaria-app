# Klistocch · gestão da marcenaria

- `web/` — o sistema (tela do escritório, no navegador do PC) e a camada que grava no servidor e guarda fotos sem internet (`shim.js`).
- `servidor/` — servidor Node (sem dependências), `launcher/` — janela do servidor (C#), `instalador/` — instalador do Windows (Inno Setup).
- `app/` — app Android **Klistocch Campo** (só a aba Campo, para os marceneiros).

O GitHub Actions gera o APK e o pacote do servidor a cada envio para `main`; os arquivos ficam na página **Releases → Última versão**.

Computador: instale `Klistocch-Servidor-Setup.exe`. Celulares: instale `Klistocch-Campo.apk`.

**Na nuvem**: o mesmo servidor roda num servidor Linux com Docker e HTTPS (login por usuário e senha, backup diário cifrado em R2/S3). Passo a passo em [`nuvem/LEIA-ME.md`](nuvem/LEIA-ME.md).

**Nota fiscal**: a NF-e sai por um provedor (Focus NFe ou Nuvem Fiscal) ou direto na SEFAZ. Como funciona e o que confirmar na homologação: [`docs/EMISSAO-POR-API.md`](docs/EMISSAO-POR-API.md).

Testes (rodam no CI): `node tools/fumaca.js servidor`, `teste-dados.js`, `teste-nuvem.js`, `teste-emissao-api.js`, `teste-nfe.js`, `teste-financeiro.js` e `(cd servidor/fiscal && npm test)`; a imagem Docker é testada por `tools/fumaca-nuvem.sh`.
