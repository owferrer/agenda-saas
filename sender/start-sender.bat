@echo off
rem Roda o sender a partir da pasta deste arquivo (usa o .env e o auth_state desta pasta).
cd /d "%~dp0"
:loop
node index.js >> sender.log 2>&1
timeout /t 10 /nobreak >nul
goto loop
