'use strict';

const { app, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const path = require('node:path');
const { createBridge } = require('./main/bridge.js');
const { createCardWindows } = require('./main/card.js');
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

  function handle(channel, action) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!card.owns(event.senderFrame)) throw new Error('会话浮窗已关闭');
      return action(...args);
    });
  }

  handle('dsh-card:sessions', (focus) => request('card-sessions', focus ? { focus } : undefined));
  handle('dsh-card:history', (session) => request('card-history', { session }));
  handle('dsh-card:state', (session, since) => request('card-state', { session, since }));
  handle('dsh-card:progress', (since) => request('card-progress', { since }, undefined, 11_000));
  handle('dsh-card:progress-list', (open) => card.setProgressList(open === true));
  handle('dsh-card:expand', (expanded) => card.setExpanded(expanded === true));
  handle('dsh-card:send', async (body) => {
    const result = await request('card-send', undefined, body);
    if (result?.ok) {
      // 从浮窗发消息时不要把主窗口弹出来：短暂保持浮窗可见，并把主窗口按回去。
      card.keepVisibleFor(2500);
      if (hostMinimized) setTimeout(minimizeHost, 700);
    }
    return result;
  });
  handle('dsh-card:model', (session) => request('card-model', { session }));
  handle('dsh-card:models', () => request('card-models'));
  handle('dsh-card:select-model', (body) => request('card-model', undefined, body));
  handle('dsh-card:dismiss', () => card.dismiss());
  handle('dsh-card:interactive', (on) => card.setInteractive(on === true));
  handle('dsh-card:drag-start', (x, y) => card.startDrag(Number(x), Number(y)));
  handle('dsh-card:drag-move', (x, y) => card.moveDrag(Number(x), Number(y)));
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
    return { ok: true };
  });

  let watcher;
  let restart;
  let hostMinimized = false;
  let quitting = false;
  function minimizeHost() {
    if (!(desktopPid > 0)) return;
    const powershell = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    const child = spawn(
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
        '-Minimize',
      ],
      { windowsHide: true, stdio: 'ignore' },
    );
    child.unref();
  }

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
      hostMinimized = state.minimized === true;
      console.log('[DSH card] minimized=' + Boolean(state.minimized) + ' fullscreen=' + Boolean(state.fullscreen));
      card.setFullscreen(state.fullscreen === true);
      card.setHostMinimized(state.minimized === true);
    });
    watcher.stderr.on('data', (chunk) => console.error('[DSH 会话浮窗] 窗口检测：' + String(chunk).trim()));
    watcher.on('error', (error) => console.error('[DSH 会话浮窗] 窗口检测启动失败：' + error.message));
    watcher.once('close', () => {
      lines.close();
      card.setHostMinimized(false);
      if (!quitting) restart = setTimeout(watchDesktop, 2500);
    });
  }
  watchDesktop();

  const liveness = setInterval(() => {
    if (hostPid && hostIsGone(hostPid)) app.quit();
  }, HOST_POLL_MS);
  app.on('before-quit', () => {
    quitting = true;
    clearInterval(liveness);
    clearTimeout(restart);
    watcher?.kill();
    card.destroy();
    callback.close();
  });
});
app.on('window-all-closed', () => {});
