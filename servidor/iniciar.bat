@echo off
chcp 65001 >nul
title Servidor Klistocch
cd /d "%~dp0"
node.exe server.js
echo.
echo O servidor parou. Feche esta janela ou aperte uma tecla para ligar de novo.
pause >nul
%0
