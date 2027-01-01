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
using System.Collections.Generic;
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
  private delegate bool EnumMonitorCallback(IntPtr monitor, IntPtr dc, IntPtr rect, IntPtr parameter);
  [DllImport("user32.dll")] private static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, EnumMonitorCallback callback, IntPtr parameter);
  [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);
  [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out RECT value, int size);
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
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);

  public struct ScreenPoint { public int x; public int y; }

  // DSH_OVERLAY_REMOTE_CONTROL_PATCH
  // Remote-control tools (for example the Sunlogin / AweSun privacy screen) cover the
  // whole monitor without meaning that the user is watching something fullscreen.
  // Ignoring them stops them from locking the session overlay into its hidden state.
  private static readonly HashSet<string> RemoteControlProcesses = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
    "AweSun", "SunloginClient", "ToDesk", "AnyDesk", "TeamViewer", "RustDesk", "oray"
  };
  private static readonly Dictionary<uint, bool> RemoteControlPidCache = new Dictionary<uint, bool>();

  public static bool IsRemoteControlProcess(uint pid) {
    if (pid == 0) return false;
    bool cached;
    if (RemoteControlPidCache.TryGetValue(pid, out cached)) return cached;
    bool result = false;
    try {
      using (var process = System.Diagnostics.Process.GetProcessById((int)pid)) {
        result = RemoteControlProcesses.Contains(process.ProcessName);
      }
    } catch {
      result = false;
    }
    if (RemoteControlPidCache.Count > 512) RemoteControlPidCache.Clear();
    RemoteControlPidCache[pid] = result;
    return result;
  }
  private static bool Covers(RECT window, RECT area) {
    return window.Left <= area.Left && window.Top <= area.Top && window.Right >= area.Right && window.Bottom >= area.Bottom;
  }

  public static ScreenPoint[] FullscreenPoints(uint overlayPid) {
    var monitors = new List<MONITORINFO>();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr monitor, IntPtr dc, IntPtr rect, IntPtr parameter) {
      var info = new MONITORINFO();
      info.cbSize = Marshal.SizeOf(info);
      if (GetMonitorInfo(monitor, ref info)) monitors.Add(info);
      return true;
    }, IntPtr.Zero);
    var covered = new HashSet<int>();
    var fullscreen = new List<ScreenPoint>();
    var name = new System.Text.StringBuilder(256);
    EnumWindows(delegate(IntPtr window, IntPtr parameter) {
      if (!IsWindowVisible(window) || IsIconic(window)) return true;
      uint pid;
      GetWindowThreadProcessId(window, out pid);
      if (overlayPid != 0 && pid == overlayPid) return true;
      if (GetClassName(window, name, name.Capacity) == 0) return true;
      var cls = name.ToString();
      if (cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd" || cls == "Progman" || cls == "WorkerW") return true;
      // DSH_OVERLAY_REMOTE_CONTROL_PATCH
      if (cls == "OrayPrivacyWnd" || IsRemoteControlProcess(pid)) return true;
      int cloaked;
      if (DwmGetWindowAttribute(window, 14, out cloaked, sizeof(int)) == 0 && cloaked != 0) return true;
      RECT bounds;
      if (DwmGetWindowAttribute(window, 9, out bounds, Marshal.SizeOf(typeof(RECT))) != 0 && !GetWindowRect(window, out bounds)) return true;
      for (int index = 0; index < monitors.Count; index++) {
        if (covered.Contains(index)) continue;
        var monitor = monitors[index];
        bool fillsScreen = Covers(bounds, monitor.rcMonitor);
        if (!fillsScreen && !Covers(bounds, monitor.rcWork)) continue;
        // A normal maximized window in front can cover a fullscreen window on this monitor.
        covered.Add(index);
        if (!fillsScreen) continue;
        fullscreen.Add(new ScreenPoint {
          x = monitor.rcMonitor.Left + (monitor.rcMonitor.Right - monitor.rcMonitor.Left) / 2,
          y = monitor.rcMonitor.Top + (monitor.rcMonitor.Bottom - monitor.rcMonitor.Top) / 2
        });
      }
      return covered.Count < monitors.Count;
    }, IntPtr.Zero);
    fullscreen.Sort(delegate(ScreenPoint a, ScreenPoint b) { return a.x == b.x ? a.y.CompareTo(b.y) : a.x.CompareTo(b.x); });
    return fullscreen.ToArray();
  }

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

  $foreground = [DshWindowState]::GetForegroundWindow()
  if ($foreground -ne [IntPtr]::Zero -and [DshWindowState]::IsWindowVisible($foreground)) {
    $foregroundPid = [uint32]0
    [void][DshWindowState]::GetWindowThreadProcessId($foreground, [ref]$foregroundPid)
    $ownProcess = ($OwnerProcessId -gt 0) -and ($foregroundPid -eq $OwnerProcessId)
    # Clicking the overlay must not start a new background cycle and collapse it.
    if (($desktopWindowPid -gt 0) -and ($foregroundPid -gt 0) -and -not $ownProcess) {
      $script:unfocused = $foregroundPid -ne $desktopWindowPid
    }
  }

  if ($desktopWindowPid -eq 0) { $script:unfocused = $false }
  $points = @([DshWindowState]::FullscreenPoints([uint32]$OwnerProcessId) | ForEach-Object {
    '{{"x":{0},"y":{1}}}' -f $_.x, $_.y
  })
  $fullscreen = $points.Count -gt 0
  $firstPoint = if ($fullscreen) { $points[0] } else { 'null' }
  return ('{{"minimized":{0},"hidden":{1},"unfocused":{2},"fullscreen":{3},"fullscreenPoint":{4},"fullscreenPoints":[{5}]}}' -f
    $minimized.ToString().ToLower(), $hidden.ToString().ToLower(),
    $script:unfocused.ToString().ToLower(), $fullscreen.ToString().ToLower(), $firstPoint, ($points -join ','))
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
