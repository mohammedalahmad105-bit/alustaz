@echo off
title Al-Ustaz
cd /d "%~dp0"
set ALUSTAZ_OPEN=1
set NODE=node
if exist runtime\node.exe set NODE=runtime\node.exe
"%NODE%" --no-warnings server\index.js
pause
