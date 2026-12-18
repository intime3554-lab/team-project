@echo off
setlocal
set "WS_PF_PROJECT=%~dp0"
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $folder=Get-Item -LiteralPath $env:WS_PF_PROJECT; $desktop=[Environment]::GetFolderPath('DesktopDirectory'); $target=Join-Path $folder.FullName 'start.cmd'; $icon=Join-Path $folder.FullName 'wooshin-dashboard.ico'; if (!(Test-Path -LiteralPath $target -PathType Leaf)) { throw 'start.cmd not found' }; $shell=New-Object -ComObject WScript.Shell; $link=$shell.CreateShortcut((Join-Path $desktop 'WS-PF.lnk')); $link.TargetPath=$target; $link.WorkingDirectory=$folder.FullName; if (Test-Path -LiteralPath $icon -PathType Leaf) { $link.IconLocation=$icon+',0' }; $link.Save(); Write-Host $link.FullName"
if errorlevel 1 (
  pause
  exit /b 1
)
