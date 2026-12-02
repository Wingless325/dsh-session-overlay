param(
  [int]$DesktopProcessId,
  [int]$HostProcessId,
  [int]$OwnerProcessId,
  [switch]$Once,
  [switch]$Minimize
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DshWindowState {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [StructLayout(LayoutKind.Sequential)]
  public struct MONITORINFO {
    public int cbSize;
    public RECT rcMonitor;
    public RECT rcWork;
    public int dwFlags;
  }
  private delegate bool EnumWindowCallback(IntPtr handle, IntPtr parameter);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowCallback callback, IntPtr parameter);
  [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr handle, uint command);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr handle, System.Text.StringBuilder text, int size);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr handle);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr handle);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr handle, int command);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr handle, out RECT rect);
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr handle, System.Text.StringBuilder name, int size);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr handle, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr handle, int flags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);

  // Process.MainWindowHandle filters out hidden windows. The title and class also
  // let us recover the main window when the watcher starts after DSH went to the tray.
  public static IntPtr FindHiddenDesktopWindow(uint processId) {
    IntPtr found = IntPtr.Zero;
    var text = new System.Text.StringBuilder(512);
    EnumWindows(delegate(IntPtr handle, IntPtr parameter) {
      uint windowPid;
      GetWindowThreadProcessId(handle, out windowPid);
      if (windowPid != processId || IsWindowVisible(handle) || GetWindow(handle, 4) != IntPtr.Zero) return true;
      if (GetClassName(handle, text, text.Capacity) == 0 || text.ToString() != "Chrome_WidgetWin_1") return true;
      if (GetWindowText(handle, text, text.Capacity) == 0) return true;
      if (!text.ToString().EndsWith("DeepSeek Harness", StringComparison.Ordinal)) return true;
      found = handle;
      return false;
    }, IntPtr.Zero);
    return found;
  }
}
'@

try { [void][DshWindowState]::SetThreadDpiAwarenessContext([IntPtr](-4)) } catch { }

$owner = Get-Process -Id $OwnerProcessId -ErrorAction SilentlyContinue
$targets = @(
  foreach ($targetId in @($DesktopProcessId, $HostProcessId) | Select-Object -Unique) {
    if ($targetId -gt 0) {
      Get-Process -Id $targetId -ErrorAction SilentlyContinue
    }
  }
)
$excluded = @('Shell_TrayWnd', 'Progman', 'WorkerW', 'Shell_SecondaryTrayWnd')
$windowHandles = @{}
$unfocused = $false

function Get-DshState {
  $minimized = $false
  $hidden = $false
  $desktopWindowPid = 0
  foreach ($target in $targets) {
    if ($target.HasExited) { continue }
    $target.Refresh()
    $handle = $target.MainWindowHandle
    if ($handle -eq [IntPtr]::Zero) {
      $handle = $windowHandles[$target.Id]
      if ($null -eq $handle) { $handle = [IntPtr]::Zero }
      $windowPid = [uint32]0
      if ($handle -ne [IntPtr]::Zero -and [DshWindowState]::IsWindow($handle)) {
        [void][DshWindowState]::GetWindowThreadProcessId($handle, [ref]$windowPid)
      }
      if ($windowPid -ne $target.Id) {
        $handle = [DshWindowState]::FindHiddenDesktopWindow($target.Id)
      }
    }
    if ($handle -eq [IntPtr]::Zero) { continue }
    $windowHandles[$target.Id] = $handle
    $desktopWindowPid = $target.Id
    $hidden = -not [DshWindowState]::IsWindowVisible($handle)
    $minimized = -not $hidden -and [DshWindowState]::IsIconic($handle)
    break
  }

  $fullscreen = $false
  $fullscreenPoint = 'null'
  $foreground = [DshWindowState]::GetForegroundWindow()
  if ($foreground -ne [IntPtr]::Zero -and [DshWindowState]::IsWindowVisible($foreground)) {
    $name = New-Object System.Text.StringBuilder 256
    [void][DshWindowState]::GetClassName($foreground, $name, $name.Capacity)
    $class = $name.ToString()
    $foregroundPid = [uint32]0
    [void][DshWindowState]::GetWindowThreadProcessId($foreground, [ref]$foregroundPid)
    $ownProcess = ($OwnerProcessId -gt 0) -and ($foregroundPid -eq $OwnerProcessId)
    # Clicking the overlay must not start a new background cycle and collapse it.
    if (($desktopWindowPid -gt 0) -and ($foregroundPid -gt 0) -and -not $ownProcess) {
      $script:unfocused = $foregroundPid -ne $desktopWindowPid
    }
    $rect = New-Object DshWindowState+RECT
    if ([DshWindowState]::GetWindowRect($foreground, [ref]$rect)) {
      $monitor = [DshWindowState]::MonitorFromWindow($foreground, 2)
      $info = New-Object DshWindowState+MONITORINFO
      $info.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($info)
      if ($monitor -ne [IntPtr]::Zero -and [DshWindowState]::GetMonitorInfo($monitor, [ref]$info)) {
        $m = $info.rcMonitor
        $coversMonitor = ($rect.Left -le $m.Left) -and ($rect.Top -le $m.Top) -and ($rect.Right -ge $m.Right) -and ($rect.Bottom -ge $m.Bottom)
        if ($coversMonitor -and -not $ownProcess -and ($excluded -notcontains $class) -and -not [DshWindowState]::IsIconic($foreground)) {
          $fullscreen = $true
          $centerX = [int](($m.Left + $m.Right) / 2)
          $centerY = [int](($m.Top + $m.Bottom) / 2)
          $fullscreenPoint = ('{{"x":{0},"y":{1}}}' -f $centerX, $centerY)
        }
      }
    }
  }

  if ($desktopWindowPid -eq 0) { $script:unfocused = $false }
  return ('{{"minimized":{0},"hidden":{1},"unfocused":{2},"fullscreen":{3},"fullscreenPoint":{4}}}' -f
    $minimized.ToString().ToLower(), $hidden.ToString().ToLower(),
    $script:unfocused.ToString().ToLower(), $fullscreen.ToString().ToLower(), $fullscreenPoint)
}

if ($Minimize) {
  foreach ($target in $targets) {
    if ($target.HasExited) { continue }
    $target.Refresh()
    $handle = $target.MainWindowHandle
    if ($handle -ne [IntPtr]::Zero) {
      [void][DshWindowState]::ShowWindow($handle, 6)
      break
    }
  }
  [Console]::WriteLine((Get-DshState))
  exit 0
}

if ($Once) {
  [Console]::WriteLine((Get-DshState))
  exit 0
}

$last = ''
while ($owner -and -not $owner.HasExited) {
  $state = Get-DshState
  if ($state -ne $last) {
    [Console]::WriteLine($state)
    $last = $state
  }
  Start-Sleep -Milliseconds 180
}
