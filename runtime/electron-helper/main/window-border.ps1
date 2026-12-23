param([Parameter(Mandatory = $true)][long]$WindowHandle)

# Windows 11 会给普通窗口画一圈系统“强调色”边框（强调色为白色时就是一条白边）。
# Electron 没有对应 API，这里用 DwmSetWindowAttribute(DWMWA_BORDER_COLOR,
# DWMWA_COLOR_NONE) 让 DWM 不再为这个浮窗画边框。失败不影响窗口本身，
# Windows 10 等不支持该属性的系统会返回错误码。
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class DshWindowBorder {
  [DllImport("dwmapi.dll")]
  public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
}
"@

$none = -2  # DWMWA_COLOR_NONE (0xFFFFFFFE)
$hr = [DshWindowBorder]::DwmSetWindowAttribute([IntPtr]$WindowHandle, 34, [ref]$none, 4)
if ($hr -ne 0) { exit 1 }
