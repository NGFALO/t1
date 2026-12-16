@echo off
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Install Node.js from https://nodejs.org
  echo Then double-click Start T1 again.
  pause
  exit /b 1
)
start "" cmd /c "ping -n 2 127.0.0.1 >nul & start http://127.0.0.1:4173"
node server.mjs
