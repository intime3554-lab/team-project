param([string]$Profile, [string]$Placement)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class DashboardWindows {
  private delegate bool Callback(IntPtr h,IntPtr data);
  [DllImport("user32.dll")] private static extern bool EnumWindows(Callback cb,IntPtr data);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr h,System.Text.StringBuilder text,int length);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
  public static uint Owner(IntPtr h) { uint pid; GetWindowThreadProcessId(h,out pid); return pid; }
  public static IntPtr Find(string prefix,int[] allowed) {
    IntPtr result=IntPtr.Zero;
    EnumWindows(delegate(IntPtr h,IntPtr data) {
      if(!IsWindowVisible(h) || Array.IndexOf(allowed,(int)Owner(h))<0) return true;
      var title=new System.Text.StringBuilder(512);
      if(GetWindowText(h,title,512)>0 && title.ToString().StartsWith(prefix,StringComparison.Ordinal)) {
        result=h; return false;
      }
      return true;
    },IntPtr.Zero);
    return result;
  }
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
    $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Placement))
    foreach ($saved in ($json | ConvertFrom-Json)) {
        if ([DashboardWindows]::Owner([IntPtr][long]$saved.handle) -ne $saved.owner) { continue }
        $value = New-Object $placementType
        foreach ($field in $placementType.GetFields()) {
            $value.($field.Name) = [int]$saved.value.($field.Name)
        }
        [DashboardWindows]::SetWindowPlacement([IntPtr][long]$saved.handle, [ref]$value) | Out-Null
    }
    return
}
$erpIds = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object {
    $_.CommandLine -and $_.CommandLine.IndexOf($Profile,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CommandLine -notmatch '\s--type='
} | Select-Object -ExpandProperty ProcessId)
if (!$erpIds.Count) { return }
$browserIds = @(Get-Process chrome,msedge -ErrorAction SilentlyContinue | Where-Object { $_.Id -notin $erpIds } | Select-Object -ExpandProperty Id)
$handle = [DashboardWindows]::Find('갱신 중 · 하나로 모은 정보, 한눈에 보는 현장', $browserIds)
$erpHandle = [DashboardWindows]::Find('', $erpIds)
if (!$handle.ToInt64() -or !$erpHandle.ToInt64()) { return }
$value = New-Object $placementType
$value.Length = [Runtime.InteropServices.Marshal]::SizeOf($value)
if (![DashboardWindows]::GetWindowPlacement($handle, [ref]$value)) { return }
$erpValue = New-Object $placementType
$erpValue.Length = [Runtime.InteropServices.Marshal]::SizeOf($erpValue)
if (![DashboardWindows]::GetWindowPlacement($erpHandle, [ref]$erpValue)) { return }
$area = [Windows.Forms.Screen]::FromHandle($handle).WorkingArea
$leftWidth = [int][Math]::Floor($area.Width / 2)
[DashboardWindows]::ShowWindow($handle, 9) | Out-Null
if (![DashboardWindows]::MoveWindow($handle, $area.Left, $area.Top, $leftWidth, $area.Height, $true)) {
    [DashboardWindows]::SetWindowPlacement($handle, [ref]$value) | Out-Null
    return
}
[DashboardWindows]::ShowWindow($erpHandle, 9) | Out-Null
if (![DashboardWindows]::MoveWindow($erpHandle, ($area.Left + $leftWidth), $area.Top, ($area.Width - $leftWidth), $area.Height, $true)) {
    [DashboardWindows]::SetWindowPlacement($handle, [ref]$value) | Out-Null
    [DashboardWindows]::SetWindowPlacement($erpHandle, [ref]$erpValue) | Out-Null
    return
}
$json = @(
    @{handle = $handle.ToInt64(); owner = [DashboardWindows]::Owner($handle); value = $value}
    @{handle = $erpHandle.ToInt64(); owner = [DashboardWindows]::Owner($erpHandle); value = $erpValue}
) | ConvertTo-Json -Depth 4 -Compress
[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))
