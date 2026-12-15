$ErrorActionPreference = 'Stop'
$runtime = if ($env:DANGJIN_DATA_DIR) { $env:DANGJIN_DATA_DIR } else { Join-Path $env:LOCALAPPDATA 'DangjinProduction' }
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
$log = Join-Path $runtime 'integrated-dashboard-server.log'
$node = (Get-Command node.exe -ErrorAction Stop).Source
$env:DANGJIN_PORT = '8766'
$mutex = [Threading.Mutex]::new($false, 'Local\DangjinIntegratedDashboardServer8766')
try {
    try { $ownsMutex = $mutex.WaitOne(0) }
    catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
    if (!$ownsMutex) { return }
    Set-Location -LiteralPath $PSScriptRoot
    while ($true) {
        try {
            $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8766/api/health' -TimeoutSec 2
            if ($health.service -eq 'dangjin-integrated-dashboard') {
                Start-Sleep -Seconds 3
                continue
            }
        } catch {
            # The server has not started or has stopped.
        }
        if ((Get-Item -LiteralPath $log -ErrorAction SilentlyContinue).Length -gt 1MB) {
            Move-Item -LiteralPath $log -Destination "$log.previous" -Force
        }
        Add-Content -LiteralPath $log -Value "$(Get-Date -Format o) Starting dashboard on 8766"
        $server = Start-Process -FilePath $node -ArgumentList 'app.mjs' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $runtime 'integrated-dashboard-server-error.log')
        $server.WaitForExit()
        Add-Content -LiteralPath $log -Value "$(Get-Date -Format o) Dashboard exited ($($server.ExitCode))"
        Start-Sleep -Seconds 3
    }
} finally {
    if ($ownsMutex) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
