# Klistocch · gestão da marcenaria

- `web/` — o sistema (tela do escritório, no navegador do PC) e a camada que grava no servidor e guarda fotos sem internet (`shim.js`).
- `servidor/` — servidor Node (sem dependências), `launcher/` — janela do servidor (C#), `instalador/` — instalador do Windows (Inno Setup).
- `app/` — app Android **Klistocch Campo** (só a aba Campo, para os marceneiros).

O GitHub Actions gera o APK e o pacote do servidor a cada envio para `main`; os arquivos ficam na página **Releases → Última versão**.

Computador: instale `Klistocch-Servidor-Setup.exe`. Celulares: instale `Klistocch-Campo.apk`.
