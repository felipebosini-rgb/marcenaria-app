# Klistocch · gestão da marcenaria

- `web/` — o sistema (tela do escritório, no navegador do PC) e a camada que grava no servidor e guarda fotos sem internet (`shim.js`).
- `servidor/` — servidor para o computador da marcenaria (Windows). Sem dependências além do Node.
- `app/` — app Android **Klistocch Campo** (só a aba Campo, para os marceneiros).

O GitHub Actions gera o APK e o pacote do servidor a cada envio para `main`; os arquivos ficam na página **Releases → Última versão**.

Instalação e uso: veja `servidor/LEIA-ME.txt`.
