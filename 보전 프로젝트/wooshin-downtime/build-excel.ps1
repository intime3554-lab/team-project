param([switch]$QA,[string]$OutputName='비가동 원인 분석 프로그램.exe')
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$compiler = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
New-Item -ItemType Directory -Force -Path 'dist' | Out-Null
$compilerArgs = @('/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',('/out:dist\'+$OutputName),'/reference:System.dll','/reference:System.Core.dll','/reference:System.Drawing.dll','/reference:System.Windows.Forms.dll','/reference:System.Web.Extensions.dll','/reference:System.Xml.dll','/reference:System.Xml.Linq.dll','/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll','ExcelProgram.cs','XlsxInput.cs','Causes.cs','ExcelTests.cs')
if($QA){$compilerArgs=@('/define:QA')+$compilerArgs}
& $compiler @compilerArgs
if ($LASTEXITCODE -ne 0) { throw '빌드 실패' }
Get-Item -LiteralPath (Join-Path 'dist' $OutputName) | Select-Object FullName,Length
