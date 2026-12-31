'use strict';

const fs = require('node:fs');
const path = require('node:path');

const PAUSE_MS = 30 * 60 * 1000;
const modes = new Set(['background', 'running', 'pending']);
const notificationModes = new Set(['off', 'important', 'followed']);

function createDisplaySettings(userData, screen, now = Date.now) {
  const file = path.join(userData, 'overlay-display.json');
  let prefs = { mode: 'background', pauseUntil: null, displayId: null, privacy: false, notificationMode: 'off', rememberSize: true };
  try {
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (modes.has(stored?.mode)) prefs.mode = stored.mode;
    if (Number.isSafeInteger(stored?.pauseUntil) && stored.pauseUntil > now())
      prefs.pauseUntil = Math.min(stored.pauseUntil, now() + PAUSE_MS);
    if (typeof stored?.displayId === 'string' && /^-?\d{1,12}$/.test(stored.displayId)) prefs.displayId = stored.displayId;
    prefs.privacy = stored?.privacy === true;
    prefs.notificationMode = notificationModes.has(stored?.notificationMode) ? stored.notificationMode : stored?.followNotifications === true ? 'followed' : 'off';
    prefs.rememberSize = stored?.rememberSize !== false;
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('[DSH 会话浮窗] 读取显示设置失败：' + error.message);
  }

  function state() {
    return { ...prefs, pauseUntil: prefs.pauseUntil > now() ? prefs.pauseUntil : null };
  }

  function change(patch) {
    if (!patch || typeof patch !== 'object' || Object.keys(patch).length !== 1) return { ok: false, reason: 'invalid' };
    const next = state();
    if (modes.has(patch.mode)) next.mode = patch.mode;
    else if (typeof patch.paused === 'boolean') next.pauseUntil = patch.paused ? now() + PAUSE_MS : null;
    else if (patch.displayId === null || (typeof patch.displayId === 'string' && /^-?\d{1,12}$/.test(patch.displayId)))
      next.displayId = patch.displayId;
    else if (typeof patch.privacy === 'boolean') next.privacy = patch.privacy;
    else if (notificationModes.has(patch.notificationMode)) next.notificationMode = patch.notificationMode;
    else if (typeof patch.rememberSize === 'boolean') next.rememberSize = patch.rememberSize;
    else return { ok: false, reason: 'invalid' };
    try {
      fs.mkdirSync(userData, { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(next), 'utf8');
      fs.renameSync(file + '.tmp', file);
    } catch (error) {
      console.error('[DSH 会话浮窗] 保存显示设置失败：' + error.message);
      return { ok: false, reason: 'save' };
    }
    prefs = next;
    return { ok: true };
  }

  function displays() {
    const primary = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((display, index) => ({
      id: String(display.id),
      label: (display.label || '显示器 ' + (index + 1)) + ' (' + display.size.width + ' × ' + display.size.height + ')',
      primary: display.id === primary,
    }));
  }

  return { state, change, displays };
}

module.exports = { createDisplaySettings };
