@echo off
setlocal
cd /d "%~dp0"
node.exe setup-erp.mjs
set "SETUP_RESULT=%errorlevel%"
pause
exit /b %SETUP_RESULT%
