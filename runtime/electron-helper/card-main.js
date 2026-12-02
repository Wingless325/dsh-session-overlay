'use strict';

const { app, BrowserWindow, dialog, globalShortcut, ipcMain, screen, shell } = require('electron');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const path = require('node:path');
const { createBridge } = require('./main/bridge.js');
const { createCardWindows } = require('./main/card.js');
const { createDisplaySettings } = require('./main/display-settings.js');
const { createReopenShortcut } = require('./main/shortcut.js');
const { HOST_POLL_MS, hostIsGone, isBrokenPipeError, parseHostPid } = require('./host-liveness.js');

const hostPid = parseHostPid(process.env.DSH_PET_HOST_PID);
const desktopPid = parseHostPid(process.env.DSH_CARD_DESKTOP_PID);
app.setName('dsh-session-overlay-electron-helper');
app.setAppUserModelId('com.dsh.session.overlay');

for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error) => {
    if (isBrokenPipeError(error)) app.exit(0);
  });
}

app.whenReady().then(() => {
  const bridge = createBridge({ isBridge: true, prefix: 'dsh-session-overlay-bridge:' });
  const callback = bridge.startCallback();
  const card = createCardWindows();
  const shortcut = createReopenShortcut(globalShortcut, app.getPath('userData'), card.toggleVisibility);
  let shortcutTimer;
  let shortcutReceipt;
  const display = createDisplaySettings(app.getPath('userData'), screen);
  let pauseTimer;
  let activityTimer;
  let activityEpoch = 0;
  let mode = 'background';

  async function request(route, query, body, timeoutMs) {
    if (!bridge.callbackUrl()) throw new Error('会话服务正在启动');
    const search = query ? '?' + new URLSearchParams(query) : '';
    const result = await bridge.hostRequest(
      body ? 'POST' : 'GET',
      '/dsh-session-overlay-7340/' + route + search,
      body && JSON.stringify(body),
      timeoutMs,
    );
    if (result.status >= 500) throw new Error('会话服务暂不可用');
    return JSON.parse(result.body);
  }

  async function watchActivity(epoch, since) {
    if (quitting || epoch !== activityEpoch) return;
    let revision = -1;
    let delay = 250;
    try {
      const state = await request('card-activity', { since }, undefined, 11_000);
      if (quitting || epoch !== activityEpoch) return;
      if (!Number.isSafeInteger(state?.revision) || typeof state.running !== 'boolean' || typeof state.pending !== 'boolean') {
        throw new Error('invalid activity snapshot');
      }
      revision = state.revision;
      card.setActivity(state);
    } catch {
      delay = 1200;
    }
    if (!quitting && epoch === activityEpoch) activityTimer = setTimeout(() => void watchActivity(epoch, revision), delay);
  }

  function applyDisplaySettings() {
    clearTimeout(pauseTimer);
    const current = display.state();
    const watchedMode = current.pauseUntil ? 'background' : current.mode;
    if (mode !== watchedMode) {
      mode = watchedMode;
      activityEpoch += 1;
      clearTimeout(activityTimer);
      card.setActivity({ running: false, pending: false });
      if (mode !== 'background') void watchActivity(activityEpoch, -1);
    }
    card.setDisplaySettings(current);
    if (current.pauseUntil) {
      pauseTimer = setTimeout(applyDisplaySettings, Math.max(1, current.pauseUntil - Date.now()));
    }
  }

  async function syncShortcut() {
    if (quitting) return;
    let delay = 0;
    try {
      const result = await request(
        'card-shortcut-sync',
        undefined,
        {
          settings: { ...shortcut.state(), display: display.state(), displays: display.displays() },
          receipt: shortcutReceipt,
        },
        15_000,
      );
      const command = result?.command;
      if (!quitting && command && command.expiresAt > Date.now() && command.id !== shortcutReceipt?.id) {
        const result = command.display ? display.change(command.display) : shortcut.change(command.accelerator);
        shortcutReceipt = { id: command.id, ...result };
        if (command.display && result.ok) applyDisplaySettings();
      }
    } catch {
      delay = 1000;
    }
    if (!quitting) shortcutTimer = setTimeout(syncShortcut, delay);
  }

  function handle(channel, action) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!card.owns(event.senderFrame)) throw new Error('会话浮窗已关闭');
      return action(...args);
    });
  }

  handle('dsh-card:sessions', (focus, selection) =>
    request('card-sessions', { ...(focus ? { focus } : {}), ...(Number.isFinite(selection) ? { selection } : {}) }),
  );
  handle('dsh-card:select-session', (sessionId) => request('card-select-session', undefined, { sessionId }, 8000));
  handle('dsh-card:outcome', (session, outcome) => request('card-outcome', { session, outcome }, undefined, 22_000));
  handle('dsh-card:check-files', (body) => request('card-check-files', undefined, body));
  handle('dsh-card:history', (session) => request('card-history', { session }));
  handle('dsh-card:subagent', (session, child) => request('card-subagent', { session, child }));
  handle('dsh-card:state', (session, since) => request('card-state', { session, since }));
  handle('dsh-card:progress', (since) => request('card-progress', { since }, undefined, 11_000));
  handle('dsh-card:progress-list', (open) => card.setProgressList(open === true));
  handle('dsh-card:expand', (expanded) => card.setExpanded(expanded === true));
  handle('dsh-card:read-outcome', (body) => request('card-read-outcome', undefined, body));
  handle('dsh-card:new-session', (sessionId) => request('card-new-session', undefined, { sessionId }));
  handle('dsh-card:image', (query) => request('card-image', query));
  ipcMain.handle('dsh-card:pick-files', async (event, sessionId) => {
    if (!card.owns(event.senderFrame)) throw new Error('会话浮窗已关闭');
    const owner = BrowserWindow.fromWebContents(event.sender);
    const selection = await dialog.showOpenDialog(owner, {
      title: '添加附件',
      properties: ['openFile', 'multiSelections'],
    });
    if (selection.canceled) return [];
    const results = [];
    for (const file of selection.filePaths) {
      try {
        results.push(await request('card-upload', undefined, { sessionId, file }, 125_000));
      } catch {
        results.push({ ok: false, message: '无法添加 ' + path.basename(file) });
      }
    }
    return results;
  });
  handle('dsh-card:send', (body) => request('card-send', undefined, body));
  handle('dsh-card:interaction', (session) => request('card-interaction', { session }));
  handle('dsh-card:decide', (body) => request('card-interaction', undefined, body, 8_000));
  handle('dsh-card:archive-session', (sessionId) => request('card-archive', undefined, { sessionId }));
  handle('dsh-card:stop-turn', (sessionId) => request('card-stop', undefined, { sessionId }));
  handle('dsh-card:model', (session) => request('card-model', { session }));
  handle('dsh-card:models', () => request('card-models'));
  handle('dsh-card:select-model', (body) => request('card-model', undefined, body));
  handle('dsh-card:dismiss', () => card.dismiss());
  handle('dsh-card:interactive', (on) => card.setInteractive(on === true));
  handle('dsh-card:drag-start', (x, y) => card.startDrag(Number(x), Number(y)));
  handle('dsh-card:drag-move', () => card.moveDrag());
  handle('dsh-card:drag-end', () => card.endDrag());
  handle('dsh-card:resize-start', (edge, x, y) => card.startResize(edge, x, y));
  handle('dsh-card:resize-move', (x, y) => card.moveResize(x, y));
  handle('dsh-card:resize-end', () => card.endResize());
  handle('dsh-card:open-host', async (target) => {
    const navigation = target?.sessionId
      ? await request('card-open', undefined, target).catch(() => undefined)
      : undefined;
    if (target?.approvalId && !navigation?.ok) {
      return { ok: false, message: navigation?.message || '无法定位这条授权请求' };
    }
    try {
      await shell.openExternal('dsh://open');
    } catch (error) {
      if (navigation?.id) await request('card-open-cancel', undefined, { id: navigation.id }).catch(() => {});
      throw error;
    }
    card.dismiss();
    return { ok: true };
  });

  let watcher;
  let restart;
  let quitting = false;
  function watchDesktop() {
    const powershell = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    watcher = spawn(
      powershell,
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        path.join(__dirname, 'main', 'watch-desktop.ps1'),
        '-DesktopProcessId',
        String(desktopPid),
        '-HostProcessId',
        String(hostPid),
        '-OwnerProcessId',
        String(process.pid),
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const lines = createInterface({ input: watcher.stdout });
    lines.on('line', (line) => {
      const text = String(line).trim();
      if (!text) return;
      let state;
      try {
        state = JSON.parse(text);
      } catch {
        return;
      }
      if (!state || typeof state !== 'object') return;
      const background = state.minimized === true || state.hidden === true || state.unfocused === true;
      console.log('[DSH card] background=' + background + ' fullscreen=' + Boolean(state.fullscreen));
      const point = state.fullscreenPoint;
      const fullscreenDisplay = state.fullscreen === true && Number.isFinite(point?.x) && Number.isFinite(point?.y)
        ? screen.getDisplayNearestPoint(screen.screenToDipPoint(point)).id
        : undefined;
      card.setDesktopState(background, state.fullscreen === true, fullscreenDisplay);
    });
    watcher.stderr.on('data', (chunk) => console.error('[DSH 会话浮窗] 窗口检测：' + String(chunk).trim()));
    watcher.on('error', (error) => console.error('[DSH 会话浮窗] 窗口检测启动失败：' + error.message));
    watcher.once('close', () => {
      lines.close();
      card.setDesktopState(false, false);
      if (!quitting) restart = setTimeout(watchDesktop, 2500);
    });
  }
  applyDisplaySettings();
  watchDesktop();
  void syncShortcut();

  const liveness = setInterval(() => {
    if (hostPid && hostIsGone(hostPid)) app.quit();
  }, HOST_POLL_MS);
  app.on('before-quit', () => {
    quitting = true;
    clearInterval(liveness);
    clearTimeout(restart);
    clearTimeout(shortcutTimer);
    clearTimeout(activityTimer);
    clearTimeout(pauseTimer);
    shortcut.dispose();
    watcher?.kill();
    card.destroy();
    callback.close();
  });
});
app.on('window-all-closed', () => {});
