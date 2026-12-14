param([switch]$QA,[string]$OutputName='비가동 원인 분석 프로그램.exe')
& (Join-Path $PSScriptRoot 'build-erp.ps1') -QA:$QA -OutputName $OutputName
