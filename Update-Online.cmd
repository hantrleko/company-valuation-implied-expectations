@echo off
setlocal
cd /d "%~dp0"
node scripts/update-online.mjs
if errorlevel 1 (
  pause
  exit /b 1
)
exit /b 0
