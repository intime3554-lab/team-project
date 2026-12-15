$ErrorActionPreference = 'Stop'
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
$entry = Join-Path $PSScriptRoot 'app.mjs'
$taskName = 'DangjinIntegratedDashboardRefresh'
$userId = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$korea = [TimeZoneInfo]::FindSystemTimeZoneById('Korea Standard Time')
$nextKorea = [TimeZoneInfo]::ConvertTime([DateTimeOffset]::Now, $korea).Date.AddHours(10)
$utc = [TimeZoneInfo]::ConvertTimeToUtc($nextKorea, $korea)
if ($utc -le [DateTime]::UtcNow) { $utc = $utc.AddDays(1) }
$localStart = $utc.ToLocalTime()
$quotedNode = $nodePath.Replace("'", "''")
$quotedEntry = $entry.Replace("'", "''")
$actionSource = "& '$quotedNode' '$quotedEntry' --refresh; exit `$LASTEXITCODE"
$payload = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($actionSource))
$powerShellPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$action = New-ScheduledTaskAction -Execute $powerShellPath -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand {0}' -f $payload) -WorkingDirectory $PSScriptRoot
$principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType Interactive -RunLevel Limited
$trigger = New-ScheduledTaskTrigger -Daily -At $localStart
# A UTC boundary keeps Korea's fixed schedule even if this PC changes time zones.
$trigger.StartBoundary = $utc.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 90)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Get-ScheduledTask -TaskName $taskName | Get-ScheduledTaskInfo
