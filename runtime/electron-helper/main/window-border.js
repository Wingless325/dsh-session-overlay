'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');

const WINDOW_BORDER_SCRIPT = path.join(__dirname, 'window-border.ps1');
const POWERSHELL = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);

/**
 * 去掉 Windows 11 给普通窗口加的系统「强调色」边框（强调色是白色时看起来就是一条白边）。
 * Electron 没有对应 API，改用 DwmSetWindowAttribute(DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE)。
 * 失败只记日志，不影响窗口本身；Windows 10 等不支持该属性的系统会返回错误码。
 */
function clearNativeWindowBorder(win) {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;
  try {
    const handle = win.getNativeWindowHandle();
    const hwnd = handle.length >= 8 ? handle.readBigUInt64LE(0).toString() : String(handle.readUInt32LE(0));
    const child = spawn(
      POWERSHELL,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', WINDOW_BORDER_SCRIPT, hwnd],
      { windowsHide: true, stdio: 'ignore' },
    );
    child.on('error', (error) => {
      console.warn('[DSH 会话浮窗] 清除系统窗口边框失败：' + error.message);
    });
    child.on('exit', (code) => {
      if (code !== 0) console.warn('[DSH 会话浮窗] 清除系统窗口边框失败，退出码 ' + code);
    });
  } catch (error) {
    console.warn('[DSH 会话浮窗] 清除系统窗口边框失败：' + error.message);
  }
}

module.exports = { clearNativeWindowBorder };
