@echo off
setlocal
cd /d "%~dp0"
set "DANGJIN_CHROME_PATH=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%DANGJIN_CHROME_PATH%" set "DANGJIN_CHROME_PATH=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not exist "%DANGJIN_CHROME_PATH%" set "DANGJIN_CHROME_PATH=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not exist "%DANGJIN_CHROME_PATH%" (
  echo Google Chrome was not found.
  goto failed
)
where node.exe >nul 2>&1
if errorlevel 1 goto failed
if not exist node_modules\playwright\package.json call npm.cmd ci --no-audit --no-fund
if not exist node_modules\pptxgenjs\package.json call npm.cmd ci --no-audit --no-fund
if errorlevel 1 goto failed
call :ready
if not errorlevel 1 goto open
schtasks.exe /Run /TN DangjinIntegratedDashboardServer >nul 2>&1
if errorlevel 1 start "" /min powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0dashboard-server.ps1"
for /L %%i in (1,1,20) do (
  call :ready
  if not errorlevel 1 goto open
  ping.exe -n 2 127.0.0.1 >nul
)
echo Dashboard did not start. See the logs in %LOCALAPPDATA%\DangjinProduction.
:failed
pause
exit /b 1

:ready
curl.exe --noproxy "*" --fail --silent --max-time 2 http://127.0.0.1:8766/api/health | findstr.exe /L /C:"dangjin-integrated-dashboard" >nul
exit /b %errorlevel%

:open
start "" "%DANGJIN_CHROME_PATH%" http://127.0.0.1:8766/
exit /b
