param([switch]$QA,[string]$OutputName='비가동 원인 분석 프로그램.exe')
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$compiler='C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
New-Item -ItemType Directory -Force -Path dist | Out-Null
$core='vendor\webview2\lib\net462\Microsoft.Web.WebView2.Core.dll'
$forms='vendor\webview2\lib\net462\Microsoft.Web.WebView2.WinForms.dll'
$loader='vendor\webview2\build\native\x64\WebView2Loader.dll'
$buildArgs=@('/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',('/out:dist\'+$OutputName),'/reference:System.dll','/reference:System.Core.dll','/reference:System.Drawing.dll','/reference:System.Windows.Forms.dll','/reference:System.Web.Extensions.dll','/reference:System.Security.dll',('/reference:'+$core),('/reference:'+$forms),('/resource:'+$core+',Microsoft.Web.WebView2.Core.dll'),('/resource:'+$forms+',Microsoft.Web.WebView2.WinForms.dll'),('/resource:'+$loader+',WebView2Loader.dll'),'/resource:erp-automation.js,erp-automation.js','ErpProgram.cs','ErpSupport.cs','Causes.cs','LocalEdits.cs','LocalEditForms.cs','CauseWorkCenterForm.cs','CauseChart.cs')
if($QA){$buildArgs=@('/define:QA')+$buildArgs}
& $compiler @buildArgs
if($LASTEXITCODE -ne 0){throw 'ERP 빌드 실패'}
Get-Item -LiteralPath (Join-Path dist $OutputName) | Select-Object FullName,Length
