import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Module = require('node:module');
const root = path.resolve(import.meta.dirname, '..');
const helperDir = path.join(root, 'runtime', 'electron-helper');
const { createDisplaySettings } = require(path.join(helperDir, 'main', 'display-settings.js'));

// 1) 显示设置：默认开启记忆，保存后可读回，非法 patch 拒绝。
const settingsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-overlay-settings-'));
const fakeScreen = { getPrimaryDisplay: () => ({ id: 1 }), getAllDisplays: () => [{ id: 1, size: { width: 2560, height: 1440 } }] };
let display = createDisplaySettings(settingsDir, fakeScreen);
assert.equal(display.state().rememberSize, true, 'rememberSize 应默认开启');
assert.deepEqual(display.change({ rememberSize: false }), { ok: true });
display = createDisplaySettings(settingsDir, fakeScreen);
assert.equal(display.state().rememberSize, false, 'rememberSize 应持久化');
assert.deepEqual(display.change({ rememberSize: 'yes' }), { ok: false, reason: 'invalid' });
assert.deepEqual(display.change({ rememberSize: true }), { ok: true });
assert.equal(display.state().rememberSize, true);

// 2) 用假 Electron 驱动真实 card.js：记住展开后的尺寸与形态，重启后仍恢复。
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-overlay-card-'));
const workArea = { x: 0, y: 0, width: 2560, height: 1400 };
let currentWindow;
class FakeWindow {
  constructor(options) {
    this.options = { ...options };
    this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height };
    this.minimum = { width: options.minWidth, height: options.minHeight };
    this.resizable = options.resizable !== false;
    this.visible = false;
    this.destroyed = false;
    this.handlers = new Map();
    this.webContents = { send() {}, setWindowOpenHandler() {}, on() {} };
    currentWindow = this;
  }
  on(name, fn) { if (!this.handlers.has(name)) this.handlers.set(name, []); this.handlers.get(name).push(fn); }
  once(name, fn) { this.on(name, fn); }
  emit(name) { for (const fn of this.handlers.get(name) ?? []) fn({ preventDefault() {} }); }
  loadFile() { return Promise.resolve(); }
  getBounds() { return { ...this.bounds }; }
  setBounds(next) { this.bounds = { ...next }; }
  setMinimumSize(width, height) { this.minimum = { width, height }; }
  isResizable() { return this.resizable; }
  setResizable(value) { this.resizable = value; }
  isVisible() { return this.visible; }
  showInactive() { this.visible = true; }
  hide() { this.visible = false; }
  focus() {}
  isDestroyed() { return this.destroyed; }
  destroy() { this.destroyed = true; this.visible = false; }
  setIgnoreMouseEvents() {}
}
const fakeElectron = {
  app: { getPath: () => tempDir },
  BrowserWindow: FakeWindow,
  screen: {
    getPrimaryDisplay: () => ({ id: 1, workArea }),
    getAllDisplays: () => [{ id: 1, workArea }],
    getDisplayMatching: () => ({ id: 1, workArea }),
    getDisplayNearestPoint: () => ({ id: 1, workArea }),
    getCursorScreenPoint: () => ({ x: 600, y: 500 }),
    on() {},
    removeListener() {},
  },
};
const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'electron') return fakeElectron;
  if (request === './window-border.js') return { clearNativeWindowBorder() {} };
  return originalLoad.call(this, request, parent, isMain);
};
const { createCardWindows } = require(path.join(helperDir, 'main', 'card.js'));
const defaults = { mode: 'background', pauseUntil: null, displayId: null, privacy: false, notificationMode: 'off', rememberSize: true };
const launch = (displaySettings = defaults, rememberSize = true) => {
  const card = createCardWindows(() => {});
  card.setDisplaySettings({ ...displaySettings, rememberSize });
  card.setDesktopState(true, false, [], 'visible');
  assert.ok(currentWindow, '退到后台后应创建浮窗');
  currentWindow.emit('ready-to-show');
  assert.equal(currentWindow.isVisible(), true, '后台时浮窗应显示');
  return card;
};

let card = launch(defaults, true);
assert.equal(currentWindow.options.width, 420, '未记忆过展开形态时从收缩态开始');
card.setExpanded(true, true);
assert.deepEqual(
  { width: currentWindow.getBounds().width, height: currentWindow.getBounds().height },
  { width: 880, height: 460 },
  '展开后使用默认展开尺寸',
);
// 模拟用户拖拽窗口边缘到 1185×773，Electron 随即触发 resized。
currentWindow.setBounds({ x: 668, y: 285, width: 1185, height: 773 });
currentWindow.emit('resized');
let saved = JSON.parse(fs.readFileSync(path.join(tempDir, 'card-window.json'), 'utf8'));
assert.equal(saved.preferExpanded, true);
assert.deepEqual(saved.sizes.expanded, { width: 1185, height: 773 });

// 切回 DSH 再最小化：开启记忆时应保持展开与尺寸，不再缩回进度条。
card.setDesktopState(false, false, [], 'visible');
assert.equal(currentWindow.isVisible(), false);
card.setDesktopState(true, false, [], 'visible');
assert.equal(currentWindow.isVisible(), true);
assert.deepEqual(
  { width: currentWindow.getBounds().width, height: currentWindow.getBounds().height },
  { width: 1185, height: 773 },
  '再次退到后台应恢复展开形态与用户尺寸',
);
card.destroy();

// 模拟重启 DSH / 浮窗 helper：新实例读取磁盘布局，直接以上次的 1185×773 展开显示。
card = launch(defaults, true);
assert.deepEqual(
  { width: currentWindow.getBounds().width, height: currentWindow.getBounds().height },
  { width: 1185, height: 773 },
  '重启后仍恢复展开形态与用户尺寸',
);
assert.equal(currentWindow.options.minWidth, 620);
assert.equal(currentWindow.options.minHeight, 340);
card.destroy();

// 关闭记忆后：仍按旧逻辑，后台切换自动收缩成进度条。
card = launch(defaults, false);
assert.equal(currentWindow.getBounds().width, 420);
card.setExpanded(true, true);
currentWindow.setBounds({ x: 668, y: 285, width: 1000, height: 640 });
currentWindow.emit('resized');
card.setDesktopState(false, false, [], 'visible');
card.setDesktopState(true, false, [], 'visible');
assert.equal(currentWindow.getBounds().width, 420, '关闭记忆后后台切换应自动收缩');
card.destroy();

Module._load = originalLoad;
fs.rmSync(settingsDir, { recursive: true, force: true });
fs.rmSync(tempDir, { recursive: true, force: true });
console.log('window-memory-smoke: OK');
