param(
  [int]$DesktopProcessId,
  [int]$HostProcessId,
  [int]$OwnerProcessId
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DshWindowState {
  [DllImport("user32.dll")]
  public static extern bool IsIconic(IntPtr handle);
}
'@
$owner = Get-Process -Id $OwnerProcessId -ErrorAction SilentlyContinue
$targets = @(
  foreach ($targetId in @($DesktopProcessId, $HostProcessId) | Select-Object -Unique) {
    if ($targetId -gt 0) {
      Get-Process -Id $targetId -ErrorAction SilentlyContinue
    }
  }
)
$last = ''
while ($owner -and -not $owner.HasExited) {
  $state = '0'
  foreach ($target in $targets) {
    if ($target.HasExited) { continue }
    $target.Refresh()
    $handle = $target.MainWindowHandle
    if ($handle -eq [IntPtr]::Zero) { continue }
    if ([DshWindowState]::IsIconic($handle)) { $state = '1' }
    break
  }
  if ($state -ne $last) {
    [Console]::WriteLine($state)
    $last = $state
  }
  Start-Sleep -Milliseconds 180
}
