'use strict';

const { app, BrowserWindow, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_WIDTH = 880;
const DEFAULT_HEIGHT = 460;
const MIN_WIDTH = 620;
const MIN_HEIGHT = 340;
const COMPACT_MIN_WIDTH = 300;
const COMPACT_MIN_HEIGHT = 84;
const COMPACT_WIDTH = 420;
const COMPACT_HEIGHT = 94;
const TASK_LIST_HEIGHT = 280;

function clampToWorkArea(bounds, area, minWidth = MIN_WIDTH, minHeight = MIN_HEIGHT) {
  const width = Math.min(area.width, Math.max(minWidth, bounds.width));
  const height = Math.min(area.height, Math.max(minHeight, bounds.height));
  return {
    x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
    width,
    height,
  };
}

function createCardWindows() {
  const file = path.join(app.getPath('userData'), 'card-window.json');
  let win;
  let ready = false;
  let minimized = false;
  let dismissed = false;
  let saveTimer;
  let expanded = false;
  let listOpen = false;
  let compactPosition;
  let expandedBounds;
  let lastSize;
  let savedState;
  let applyingBounds = false;
  let interactive = false;
  let dragging;
  let fullscreen = false;
  let suppressHideUntil = 0;

  function readLayout() {
    try {
      const layout = JSON.parse(fs.readFileSync(file, 'utf8'));
      const hasPosition = (bounds) => Number.isSafeInteger(bounds?.x) && Number.isSafeInteger(bounds?.y);
      const hasBounds = (bounds) =>
        hasPosition(bounds) &&
        Number.isSafeInteger(bounds.width) &&
        Number.isSafeInteger(bounds.height) &&
        bounds.width > 0 &&
        bounds.height > 0;
      if (hasPosition(layout?.compact)) compactPosition = layout.compact;
      if (hasBounds(layout?.expanded)) expandedBounds = layout.expanded;
      if (hasBounds(layout?.lastSize)) lastSize = { width: layout.lastSize.width, height: layout.lastSize.height };
      if (!compactPosition && hasBounds(layout)) {
        // The previous format stored a virtual full window with the same bottom and right edges.
        compactPosition = { x: layout.x + layout.width - COMPACT_WIDTH, y: layout.y + layout.height - COMPACT_HEIGHT };
        expandedBounds = {
          x: layout.x,
          y: layout.y,
          width: layout.width,
          height: layout.height < MIN_HEIGHT ? DEFAULT_HEIGHT : layout.height,
        };
      }
    } catch {
      // Missing or invalid settings use the default monitor location.
    }
  }

  function adoptActualSize() {
    if (!win || win.isDestroyed()) return;
    const bounds = win.getBounds();
    lastSize = { width: bounds.width, height: bounds.height };
  }

  function saveBounds() {
    clearTimeout(saveTimer);
    if (applyingBounds || !win || win.isDestroyed()) return;
    const bounds = win.getBounds();
    lastSize = { width: bounds.width, height: bounds.height };
    if (expanded) expandedBounds = bounds;
    else if (!listOpen) compactPosition = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
    const layout = JSON.stringify({ compact: compactPosition, expanded: expandedBounds, lastSize });
    if (savedState === layout) return;
    try {
      fs.writeFileSync(file, layout, 'utf8');
      savedState = layout;
    } catch (error) {
      console.error('[DSH 会话浮窗] 保存窗口位置失败：' + error.message);
    }
  }

  function keepInWorkArea() {
    if (applyingBounds || !win || win.isDestroyed()) return;
    const bounds = win.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const next = clampToWorkArea(
      bounds,
      area,
      expanded ? MIN_WIDTH : COMPACT_MIN_WIDTH,
      expanded ? MIN_HEIGHT : COMPACT_MIN_HEIGHT,
    );
    if (Object.keys(next).some((key) => next[key] !== bounds[key])) win.setBounds(next);
  }

  function setProgressList(open) {
    if (!win || win.isDestroyed() || expanded || listOpen === open) return listOpen;
    if (!listOpen) saveBounds();
    const desired = {
      ...compactPosition,
      width: lastSize?.width ?? compactPosition.width ?? COMPACT_WIDTH,
      height: listOpen ? TASK_LIST_HEIGHT : (lastSize?.height ?? compactPosition.height ?? COMPACT_HEIGHT),
    };
    const area = screen.getDisplayMatching(desired).workArea;
    applyingBounds = true;
    try {
      listOpen = open;
      win.setBounds(clampToWorkArea(desired, area, COMPACT_MIN_WIDTH, COMPACT_MIN_HEIGHT));
    } finally {
      applyingBounds = false;
    }
    return listOpen;
  }

  function setExpanded(next) {
    if (!win || win.isDestroyed() || expanded === next) return expanded;
    if (listOpen) setProgressList(false);
    saveBounds();
    const current = win.getBounds();
    const desired = next
      ? {
          ...(expandedBounds ?? {
            x: current.x + current.width - DEFAULT_WIDTH,
            y: current.y + current.height - DEFAULT_HEIGHT,
          }),
          width: lastSize?.width ?? expandedBounds?.width ?? DEFAULT_WIDTH,
          height: lastSize?.height ?? expandedBounds?.height ?? DEFAULT_HEIGHT,
        }
      : {
          ...compactPosition,
          width: lastSize?.width ?? compactPosition.width ?? COMPACT_WIDTH,
          height: lastSize?.height ?? compactPosition.height ?? COMPACT_HEIGHT,
        };
    const area = screen.getDisplayMatching(desired).workArea;
    applyingBounds = true;
    try {
      expanded = next;
      win.setResizable(true);
      win.setMinimumSize(
        Math.min(COMPACT_MIN_WIDTH, area.width),
        Math.min(COMPACT_MIN_HEIGHT, area.height),
      );
      win.setBounds(clampToWorkArea(desired, area, COMPACT_MIN_WIDTH, COMPACT_MIN_HEIGHT));
    } finally {
      applyingBounds = false;
    }
    saveBounds();
    return expanded;
  }

  function updateVisibility() {
    if (!win || win.isDestroyed() || !ready) return;
    const keepForSend = Date.now() < suppressHideUntil;
    if ((minimized || keepForSend) && !dismissed && !fullscreen) {
      if (!win.isVisible()) {
        keepInWorkArea();
        win.showInactive();
      }
    } else if (win.isVisible()) {
      saveBounds();
      win.hide();
    }
  }

  function create() {
    readLayout();
    const remembered = compactPosition && {
      ...compactPosition,
      width: lastSize?.width ?? compactPosition.width ?? COMPACT_WIDTH,
      height: lastSize?.height ?? compactPosition.height ?? COMPACT_HEIGHT,
    };
    const area = (
      remembered ? screen.getDisplayMatching(remembered) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    ).workArea;
    expanded = false;
    listOpen = false;
    const bounds = clampToWorkArea(
      remembered ?? {
        x: area.x + area.width - COMPACT_WIDTH - 24,
        y: area.y + area.height - COMPACT_HEIGHT - 24,
        width: COMPACT_WIDTH,
        height: COMPACT_HEIGHT,
      },
      area,
      false,
    );
    win = new BrowserWindow({
      ...bounds,
      minWidth: Math.min(320, area.width),
      minHeight: Math.min(120, area.height),
      frame: false,
      backgroundColor: '#15191f',
      // 允许用户拖动边框调整大小；尺寸会按形态分别记住。
      resizable: true,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      title: 'DSH 会话浮窗',
      webPreferences: {
        preload: path.join(__dirname, '..', 'card-preload.js'),
        contextIsolation: true,
        sandbox: true,
        spellcheck: false,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.once('ready-to-show', () => {
      ready = true;
      adoptActualSize();
      win.setIgnoreMouseEvents(true, { forward: true });
      startHitTest();
      updateVisibility();
    });
    const scheduleSave = () => {
      if (applyingBounds) return;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveBounds, 250);
    };
    win.on('show', () => win.webContents.send('dsh-card:visibility', true));
    win.on('hide', () => win.webContents.send('dsh-card:visibility', false));
    win.on('move', scheduleSave);
    const finishPlacement = () => {
      if (applyingBounds) return;
      keepInWorkArea();
      saveBounds();
    };
    win.on('moved', finishPlacement);
    win.on('resized', finishPlacement);
    screen.on('display-metrics-changed', keepInWorkArea);
    screen.on('display-removed', keepInWorkArea);
    win.on('resize', scheduleSave);
    win.on('close', (event) => {
      event.preventDefault();
      dismiss();
    });
    void win.loadFile(path.join(__dirname, '..', 'card.html')).catch((error) => {
      console.error('[DSH 会话浮窗] 界面加载失败：' + error.message);
      destroy();
    });
  }

  // 自定义拖动：由渲染端用 pointer + 屏幕坐标驱动，避免 -webkit-app-region
  // 在透明置顶窗 + setIgnoreMouseEvents 组合下失效。
  let dragResizable = false;

  let resizeEdge = '';
  let resizeStart;

  function startResize(edge, pointerX, pointerY) {
    if (!win || win.isDestroyed()) return;
    resizeEdge = typeof edge === 'string' ? edge : '';
    resizeStart = { x: pointerX, y: pointerY, bounds: win.getBounds() };
    if (!win.isResizable()) win.setResizable(true);
  }

  function moveResize(pointerX, pointerY) {
    if (!resizeEdge || !resizeStart || !win || win.isDestroyed()) return;
    const dx = pointerX - resizeStart.x;
    const dy = pointerY - resizeStart.y;
    const base = resizeStart.bounds;
    const minWidth = COMPACT_MIN_WIDTH;
    const minHeight = COMPACT_MIN_HEIGHT;
    let x = base.x;
    let y = base.y;
    let width = base.width;
    let height = base.height;
    if (resizeEdge.includes('e')) width = base.width + dx;
    if (resizeEdge.includes('s')) height = base.height + dy;
    if (resizeEdge.includes('w')) {
      x = base.x + dx;
      width = base.width - dx;
    }
    if (resizeEdge.includes('n')) {
      y = base.y + dy;
      height = base.height - dy;
    }
    if (width < minWidth) {
      if (resizeEdge.includes('w')) x = base.x + base.width - minWidth;
      width = minWidth;
    }
    if (height < minHeight) {
      if (resizeEdge.includes('n')) y = base.y + base.height - minHeight;
      height = minHeight;
    }
    const area = screen.getDisplayMatching(base).workArea;
    applyingBounds = true;
    try {
      win.setBounds(
        clampToWorkArea(
          { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) },
          area,
          minWidth,
          minHeight,
        ),
      );
    } finally {
      applyingBounds = false;
    }
  }

  function endResize() {
    if (!resizeEdge) return;
    resizeEdge = '';
    resizeStart = undefined;
    saveBounds();
  }

  function startDrag(pointerX, pointerY) {
    if (!win || win.isDestroyed()) return false;
    const bounds = win.getBounds();
    // Windows 上透明无框 + resizable:false 的窗口可能拒绝程序化 setBounds，
    // 拖动期间临时放开 resizable，结束后恢复。
    dragResizable = win.isResizable();
    if (!dragResizable) win.setResizable(true);
    dragging = { pointerX, pointerY, x: bounds.x, y: bounds.y };
    return true;
  }

  function moveDrag(pointerX, pointerY) {
    if (!dragging || !win || win.isDestroyed()) return false;
    const bounds = win.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const next = clampToWorkArea(
      {
        x: dragging.x + (pointerX - dragging.pointerX),
        y: dragging.y + (pointerY - dragging.pointerY),
        width: bounds.width,
        height: bounds.height,
      },
      area,
      expanded,
    );
    applyingBounds = true;
    try {
      win.setBounds(next);
    } finally {
      applyingBounds = false;
    }
    return true;
  }

  function endDrag() {
    if (!dragging) return;
    dragging = undefined;
    if (win && !win.isDestroyed() && !dragResizable) win.setResizable(false);
    dragResizable = false;
    saveBounds();
  }

  // 由主进程轮询光标位置来决定穿透：渲染端在 setIgnoreMouseEvents(true) 下
  // 收不到 pointermove（forward 只转发移动消息，Chromium 不派发 pointer 事件），
  // 所以不能依赖页面 JS 的 hit-test 来解除穿透。
  let hitTimer;
  function syncHitTest() {
    if (!win || win.isDestroyed() || !ready) return;
    if (!win.isVisible()) return;
    const bounds = win.getBounds();
    const cursor = screen.getCursorScreenPoint();
    const inside =
      cursor.x >= bounds.x &&
      cursor.y >= bounds.y &&
      cursor.x < bounds.x + bounds.width &&
      cursor.y < bounds.y + bounds.height;
    win.setIgnoreMouseEvents(!inside, { forward: true });
  }

  function startHitTest() {
    if (hitTimer) clearInterval(hitTimer);
    hitTimer = setInterval(syncHitTest, 80);
  }

  function setInteractive(next) {
    const value = Boolean(next);
    if (value === interactive) return;
    interactive = value;
    if (win && !win.isDestroyed()) win.setIgnoreMouseEvents(!value, { forward: true });
  }

  function setFullscreen(next) {
    const value = Boolean(next);
    if (value === fullscreen) return;
    fullscreen = value;
    updateVisibility();
  }

  function setHostMinimized(next) {
    if (minimized === next) return;
    minimized = next;
    if (!next) dismissed = false;
    if (next) {
      if (!win) create();
      else {
        if (listOpen) setProgressList(false);
        setExpanded(false);
      }
    }
    updateVisibility();
  }

  function keepVisibleFor(ms) {
    suppressHideUntil = Date.now() + Math.max(0, Number(ms) || 0);
    if (!win || win.isDestroyed() || !ready) return;
    if (!win.isVisible() && !dismissed) {
      keepInWorkArea();
      win.showInactive();
    }
  }

  function dismiss() {
    dismissed = true;
    updateVisibility();
  }

  function destroy() {
    if (hitTimer) clearInterval(hitTimer);
    hitTimer = undefined;
    screen.removeListener('display-metrics-changed', keepInWorkArea);
    screen.removeListener('display-removed', keepInWorkArea);
    saveBounds();
    win?.destroy();
    win = undefined;
    ready = false;
  }

  return {
    setHostMinimized,
    setFullscreen,
    setInteractive,
    setExpanded,
    keepVisibleFor,
    startDrag,
    moveDrag,
    endDrag,
    startResize,
    moveResize,
    endResize,
    setProgressList,
    dismiss,
    destroy,
    owns: (frame) => Boolean(frame && win && !win.isDestroyed() && frame === win.webContents.mainFrame),
  };
}

module.exports = { createCardWindows, clampToWorkArea };
