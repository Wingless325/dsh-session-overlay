'use strict';

const fs = require('node:fs');
const path = require('node:path');
const DEFAULT_SHORTCUT = 'Control+Alt+Shift+D';
const CONVERSATION_ENTER = /^(?:(?:Ctrl|Control|CommandOrControl|CmdOrCtrl|Cmd|Command|Meta|Super|Shift)\+)?(?:Enter|Return)$/i;

function createReopenShortcut(globalShortcut, userData, reopen) {
  const file = path.join(userData, 'overlay-shortcut.json');
  let accelerator = DEFAULT_SHORTCUT;
  let registered;
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved.accelerator === null || typeof saved.accelerator === 'string') {
      accelerator = CONVERSATION_ENTER.test(saved.accelerator ?? '') ? null : saved.accelerator;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('[DSH 会话浮窗] 读取快捷键失败：' + error.message);
  }

  function register(value) {
    try {
      return globalShortcut.register(value, reopen);
    } catch {
      return false;
    }
  }

  if (accelerator) {
    if (register(accelerator)) registered = accelerator;
    else console.error('[DSH 会话浮窗] 唤回快捷键不可用：' + accelerator);
  }

  return {
    state: () => ({ accelerator, defaultAccelerator: DEFAULT_SHORTCUT, active: Boolean(registered) }),
    change(next) {
      if (next !== null && CONVERSATION_ENTER.test(next)) return { ok: false, reason: 'invalid' };
      if (next === accelerator && (next === null || registered === next)) return { ok: true };
      const newlyRegistered = next !== null && next !== registered;
      if (newlyRegistered && !register(next)) return { ok: false, reason: 'conflict' };
      try {
        fs.mkdirSync(userData, { recursive: true });
        fs.writeFileSync(file + '.tmp', JSON.stringify({ accelerator: next }), 'utf8');
        fs.renameSync(file + '.tmp', file);
      } catch (error) {
        if (newlyRegistered) globalShortcut.unregister(next);
        console.error('[DSH 会话浮窗] 保存快捷键失败：' + error.message);
        return { ok: false, reason: 'save' };
      }
      if (registered && registered !== next) globalShortcut.unregister(registered);
      accelerator = next;
      registered = next ?? undefined;
      return { ok: true };
    },
    dispose() {
      if (registered) globalShortcut.unregister(registered);
    },
  };
}

module.exports = { createReopenShortcut };
