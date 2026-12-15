param([string]$Profile, [string]$Placement)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class DashboardWindows {
  [StructLayout(LayoutKind.Sequential)]
  public struct Placement {
    public int Length, Flags, Show, MinX, MinY, MaxX, MaxY, Left, Top, Right, Bottom;
  }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowPlacement(IntPtr hwnd, ref Placement value);
  [DllImport("user32.dll")] public static extern bool SetWindowPlacement(IntPtr hwnd, ref Placement value);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int command);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hwnd, int x, int y, int w, int h, bool repaint);
}
"@
[DashboardWindows]::SetProcessDPIAware() | Out-Null
$placementType = [DashboardWindows+Placement]
if ($Placement) {
    $saved = $Placement | ConvertFrom-Json
    $value = New-Object $placementType
    foreach ($field in $placementType.GetFields()) {
        $value.($field.Name) = [int]$saved.value.($field.Name)
    }
    if (![DashboardWindows]::SetWindowPlacement([IntPtr][long]$saved.handle, [ref]$value)) {
        throw 'Could not restore dashboard window.'
    }
    return
}
$erpIds = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object {
    $_.CommandLine -and $_.CommandLine.Contains($Profile) -and $_.CommandLine -notmatch '\s--type='
} | Select-Object -ExpandProperty ProcessId
$chrome = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object MainWindowHandle
$erp = $chrome | Where-Object { $_.Id -in $erpIds } | Select-Object -First 1
$dashboard = $chrome | Where-Object {
    $_.Id -notin $erpIds -and $_.MainWindowTitle -like '생산 납품 재고 수급 현황판*'
} | Select-Object -First 1
if (!$erp -or !$dashboard) { return }

$handle = $dashboard.MainWindowHandle
$value = New-Object $placementType
$value.Length = [Runtime.InteropServices.Marshal]::SizeOf($value)
if (![DashboardWindows]::GetWindowPlacement($handle, [ref]$value)) { return }
$area = [Windows.Forms.Screen]::FromHandle($handle).WorkingArea
$leftWidth = [int][Math]::Floor($area.Width / 2)
[DashboardWindows]::ShowWindow($handle, 9) | Out-Null
if (![DashboardWindows]::MoveWindow($handle, $area.Left, $area.Top, $leftWidth, $area.Height, $true)) {
    [DashboardWindows]::SetWindowPlacement($handle, [ref]$value) | Out-Null
    return
}
[DashboardWindows]::ShowWindow($erp.MainWindowHandle, 9) | Out-Null
if (![DashboardWindows]::MoveWindow($erp.MainWindowHandle, ($area.Left + $leftWidth), $area.Top, ($area.Width - $leftWidth), $area.Height, $true)) {
    [DashboardWindows]::SetWindowPlacement($handle, [ref]$value) | Out-Null
    return
}
@{handle = $handle.ToInt64(); value = $value} | ConvertTo-Json -Compress
