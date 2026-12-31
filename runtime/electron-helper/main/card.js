'use strict';

const { app, BrowserWindow, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { clearNativeWindowBorder } = require('./window-border.js');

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

function createCardWindows(onVisibilityStatus) {
  const file = path.join(app.getPath('userData'), 'card-window.json');
  let win;
  let ready = false;
  let desktopInBackground = false;
  let desktopWindow = 'visible';
  let minimizeCycle = 0;
  let lastVisibility;
  let visibilityOverride;
  let pendingOutcome;
  let locatingWindow = false;
  let saveTimer;
  let expanded = false;
  // 用户最后一次主动选择/调整的形态；仅在 rememberSize 开启时生效。
  let preferExpanded = false;
  let listOpen = false;
  let compactPosition;
  let expandedBounds;
  // 两种形态各自记住尺寸：拖进度条不该把展开面板一起改大，反之亦然。
  let compactSize = { width: COMPACT_WIDTH, height: COMPACT_HEIGHT };
  let expandedSize = { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  let savedState;
  let applyingBounds = false;
  let managedBounds;
  let interactive = false;
  let dragging;
  let fullscreen = false;
  let fullscreenDisplays = [];
  let displaySettings = { mode: 'background', pauseUntil: null, displayId: null, privacy: false, rememberSize: true };
  let activity = { running: false, pending: false };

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
      const hasSize = (size) =>
        Number.isSafeInteger(size?.width) && Number.isSafeInteger(size?.height) && size.width > 0 && size.height > 0;
      if (hasPosition(layout?.compact)) compactPosition = layout.compact;
      if (hasBounds(layout?.expanded)) {
        expandedBounds = layout.expanded;
        expandedSize = { width: expandedBounds.width, height: expandedBounds.height };
      }
      if (hasSize(layout?.compact)) compactSize = { width: layout.compact.width, height: layout.compact.height };
      if (hasSize(layout?.sizes?.compact)) compactSize = { ...layout.sizes.compact };
      if (hasSize(layout?.sizes?.expanded)) expandedSize = { ...layout.sizes.expanded };
      preferExpanded = layout?.preferExpanded === true;
      // 旧版只记一份尺寸：把它归给展开形态，进度条形态回到默认尺寸。
      if (!expandedBounds && !layout?.sizes && hasSize(layout?.lastSize)) expandedSize = { ...layout.lastSize };
      if (!compactPosition && hasBounds(layout)) {
        // The previous format stored a virtual full window with the same bottom and right edges.
        compactPosition = { x: layout.x + layout.width - COMPACT_WIDTH, y: layout.y + layout.height - COMPACT_HEIGHT };
        expandedBounds = {
          x: layout.x,
          y: layout.y,
          width: layout.width,
          height: layout.height < MIN_HEIGHT ? DEFAULT_HEIGHT : layout.height,
        };
        expandedSize = { width: expandedBounds.width, height: expandedBounds.height };
      }
    } catch {
      // Missing or invalid settings use the default monitor location.
    }
  }

  function pinnedDisplay() {
    return displaySettings.displayId === null
      ? undefined
      : screen.getAllDisplays().find((item) => String(item.id) === displaySettings.displayId);
  }

  function currentDisplay() {
    const pinned = pinnedDisplay();
    if (pinned) return pinned;
    if (win && !win.isDestroyed()) return screen.getDisplayMatching(win.getBounds());
    if (compactPosition) return screen.getDisplayMatching({ ...compactPosition, ...compactSize });
    return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  }

  function blocksFullscreen() {
    return fullscreen && (!fullscreenDisplays.length || fullscreenDisplays.includes(currentDisplay().id));
  }

  function isManaged(bounds) {
    return managedBounds && Object.keys(bounds).every((key) => bounds[key] === managedBounds[key]);
  }

  function applyBounds(
    bounds,
    minWidth,
    minHeight,
    updateLimits = false,
    area = (pinnedDisplay() ?? screen.getDisplayMatching(bounds)).workArea,
  ) {
    applyingBounds = true;
    try {
      if (updateLimits) win.setMinimumSize(Math.min(minWidth, area.width), Math.min(minHeight, area.height));
      win.setBounds(clampToWorkArea(bounds, area, minWidth, minHeight));
      managedBounds = win.getBounds();
    } finally {
      applyingBounds = false;
    }
  }

  function saveBounds(userChanged = false, positionOnly = false) {
    clearTimeout(saveTimer);
    if (applyingBounds || dragging || !win || win.isDestroyed() || listOpen) return;
    const bounds = win.getBounds();
    if (userChanged || !isManaged(bounds) || !(expanded ? expandedBounds : compactPosition)) {
      if (expanded) {
        expandedBounds = bounds;
        if (!positionOnly) expandedSize = { width: bounds.width, height: bounds.height };
        if (userChanged && !positionOnly) preferExpanded = true;
      } else {
        compactPosition = bounds;
        if (!positionOnly) compactSize = { width: bounds.width, height: bounds.height };
      }
    }
    const layout = JSON.stringify({
      compact: compactPosition,
      expanded: expandedBounds,
      sizes: { compact: compactSize, expanded: expandedSize },
      preferExpanded,
    });
    if (savedState === layout) return;
    try {
      fs.writeFileSync(file, layout, 'utf8');
      savedState = layout;
    } catch (error) {
      console.error('[DSH 会话浮窗] 保存窗口位置失败：' + error.message);
    }
  }

  function keepInWorkArea() {
    if (applyingBounds || dragging || !win || win.isDestroyed()) return;
    const bounds = win.getBounds();
    const area = (pinnedDisplay() ?? screen.getDisplayMatching(bounds)).workArea;
    const next = clampToWorkArea(
      bounds,
      area,
      expanded ? MIN_WIDTH : COMPACT_MIN_WIDTH,
      expanded ? MIN_HEIGHT : COMPACT_MIN_HEIGHT,
    );
    if (Object.keys(next).some((key) => next[key] !== bounds[key])) {
      applyBounds(next, expanded ? MIN_WIDTH : COMPACT_MIN_WIDTH, expanded ? MIN_HEIGHT : COMPACT_MIN_HEIGHT, true, area);
    }
  }

  function onDisplayChange() {
    keepInWorkArea();
    // A work-area change can clamp the window without a user resize. Persist the
    // repaired position so the next start does not jump back to the stale layout.
    saveBounds();
    updateVisibility();
  }

  function finishGestures() {
    endDrag();
    endResize();
  }

  function setProgressList(open) {
    if (!win || win.isDestroyed() || expanded || listOpen === open) return listOpen;
    finishGestures();
    if (!listOpen) saveBounds();
    listOpen = open;
    const desired = {
      ...compactPosition,
      width: compactSize.width,
      height: open ? Math.max(TASK_LIST_HEIGHT, compactSize.height) : compactSize.height,
    };
    win.setResizable(true);
    applyBounds(desired, COMPACT_MIN_WIDTH, COMPACT_MIN_HEIGHT);
    win.setResizable(!open);
    return listOpen;
  }

  function setExpanded(next, rememberPreference = false) {
    if (!win || win.isDestroyed() || expanded === next) return expanded;
    finishGestures();
    if (listOpen) setProgressList(false);
    saveBounds();
    const current = win.getBounds();
    expanded = next;
    // 展开后记住“上次是展开形态”；只有手动收起（rememberPreference）才改回收缩形态。
    if (expanded) preferExpanded = true;
    else if (rememberPreference) preferExpanded = false;
    const desired = expanded
      ? {
          ...(expandedBounds ?? {
            x: current.x + current.width - expandedSize.width,
            y: current.y + current.height - expandedSize.height,
          }),
          ...expandedSize,
        }
      : { ...compactPosition, ...compactSize };
    win.setResizable(true);
    applyBounds(desired, expanded ? MIN_WIDTH : COMPACT_MIN_WIDTH, expanded ? MIN_HEIGHT : COMPACT_MIN_HEIGHT, true);
    saveBounds();
    updateVisibility();
    return expanded;
  }

  function publishVisibility() {
    const visible = win.isVisible();
    const outcome = visible && expanded ? pendingOutcome : undefined;
    const state = { visible, expanded, listOpen, minimizeCycle, desktopWindow, compactPrivacy: displaySettings.privacy,
      displayMode: displaySettings.mode,
      ...(outcome ? { outcome } : {}) };
    const signature = JSON.stringify(state);
    if (signature === lastVisibility && !outcome) return;
    lastVisibility = signature;
    if (outcome) {
      pendingOutcome = undefined;
      visibilityOverride = true;
    }
    win.webContents.send('dsh-card:visibility', state);
    if (outcome) win.focus();
  }

  function wantsVisibility() {
    const modeAllows = displaySettings.mode === 'background' || activity[displaySettings.mode];
    return Boolean(pendingOutcome) || locatingWindow || (visibilityOverride ?? (desktopInBackground && !displaySettings.pauseUntil && (modeAllows || expanded)));
  }

  function visibilityStatus() {
    if (visibilityOverride === false && !pendingOutcome && !locatingWindow) return 'dismissed';
    if (displaySettings.pauseUntil && visibilityOverride !== true && !pendingOutcome && !locatingWindow) return 'paused';
    if (blocksFullscreen()) return 'fullscreen';
    if (wantsVisibility()) return 'visible';
    if (!desktopInBackground) return 'desktop-active';
    return displaySettings.mode === 'running' ? 'waiting-running' : 'waiting-pending';
  }

  function updateVisibility() {
    const status = visibilityStatus();
    onVisibilityStatus?.(status);
    const visible = status === 'visible';
    if (!win || win.isDestroyed()) {
      if (visible) create();
      return;
    }
    if (!ready) return;
    if (visible && pendingOutcome && !expanded) {
      setExpanded(true);
      return;
    }
    if (visible) {
      if (!win.isVisible()) {
        keepInWorkArea();
        win.showInactive();
      }
      if (pendingOutcome) publishVisibility();
      if (locatingWindow) {
        locatingWindow = false;
        visibilityOverride = true;
        saveBounds(true, true);
        win.focus();
      }
    } else if (win.isVisible()) {
      finishGestures();
      saveBounds();
      win.hide();
    }
  }

  function create() {
    ready = false;
    lastVisibility = undefined;
    const restoreExpanded = displaySettings.rememberSize && preferExpanded;
    const remembered = restoreExpanded && expandedBounds
      ? { ...expandedBounds, width: expandedSize.width, height: expandedSize.height }
      : compactPosition && {
          ...compactPosition,
          width: compactSize.width,
          height: compactSize.height,
        };
    const area = currentDisplay().workArea;
    expanded = restoreExpanded;
    listOpen = false;
    const bounds = clampToWorkArea(
      remembered ?? {
        x: area.x + 24,
        y: area.y + area.height - COMPACT_HEIGHT - 24,
        width: COMPACT_WIDTH,
        height: COMPACT_HEIGHT,
      },
      area,
      expanded ? MIN_WIDTH : COMPACT_MIN_WIDTH,
      expanded ? MIN_HEIGHT : COMPACT_MIN_HEIGHT,
    );
    win = new BrowserWindow({
      ...bounds,
      minWidth: Math.min(expanded ? MIN_WIDTH : COMPACT_MIN_WIDTH, area.width),
      minHeight: Math.min(expanded ? MIN_HEIGHT : COMPACT_MIN_HEIGHT, area.height),
      frame: false,
      backgroundColor: '#15191f',
      // 允许用户拖动边框调整大小；尺寸会按形态分别记住。
      resizable: true,
      // Electron 43 paints a thin white native frame around a frameless resizable
      // window on Windows 11. Our drag/resize is custom (pointer events in the
      // renderer), so the native thick frame is not needed and can be removed.
      thickFrame: false,
      roundedCorners: false,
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
      // Apply after the native window is fully created; DWM may reset the border
      // colour while Electron finishes setup.
      clearNativeWindowBorder(win);
      managedBounds = win.getBounds();
      // 默认整窗穿透；指针落到 [data-hit] 区域后由渲染端接管。forward 让
      // 忽略鼠标时仍能收到移动事件，悬停检测/离开恢复才不会失灵。
      applyMousePassthrough();
      updateVisibility();
    });
    const scheduleSave = () => {
      if (applyingBounds || dragging || listOpen || isManaged(win.getBounds())) return;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveBounds, 250);
    };
    win.on('show', publishVisibility);
    win.on('hide', publishVisibility);
    win.on('move', scheduleSave);
    const finishPlacement = () => {
      if (applyingBounds || dragging || listOpen || isManaged(win.getBounds())) return;
      keepInWorkArea();
      saveBounds(true);
    };
    win.on('moved', finishPlacement);
    win.on('resized', finishPlacement);
    screen.on('display-added', onDisplayChange);
    screen.on('display-metrics-changed', onDisplayChange);
    screen.on('display-removed', onDisplayChange);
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
  let resizeTimer;

  function stopResizeTimer() {
    if (resizeTimer) {
      clearInterval(resizeTimer);
      resizeTimer = undefined;
    }
  }

  // 由主进程按屏幕光标轮询驱动缩放：指针拖出旧窗口边界时渲染端会收不到
  // pointermove，若依赖事件就会“向外拉突然停住”。主进程轮询不依赖窗口内事件。
  function startResize(edge, pointerX, pointerY) {
    if (!win || win.isDestroyed() || listOpen) return;
    resizeEdge = typeof edge === 'string' ? edge : '';
    const startPoint = screen.getCursorScreenPoint();
    resizeStart = {
      x: Number.isFinite(startPoint?.x) ? startPoint.x : pointerX,
      y: Number.isFinite(startPoint?.y) ? startPoint.y : pointerY,
      bounds: win.getBounds(),
    };
    if (!win.isResizable()) win.setResizable(true);
    stopResizeTimer();
    resizeTimer = setInterval(() => {
      if (!resizeEdge || !resizeStart || !win || win.isDestroyed()) {
        stopResizeTimer();
        return;
      }
      moveResize();
    }, 16);
  }

  function moveResize() {
    if (!resizeEdge || !resizeStart || !win || win.isDestroyed()) return;
    const point = screen.getCursorScreenPoint();
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return;
    const dx = point.x - resizeStart.x;
    const dy = point.y - resizeStart.y;
    const base = resizeStart.bounds;
    const minWidth = expanded ? MIN_WIDTH : COMPACT_MIN_WIDTH;
    const minHeight = expanded ? MIN_HEIGHT : COMPACT_MIN_HEIGHT;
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
    const area = (pinnedDisplay() ?? screen.getDisplayMatching(base)).workArea;
    const next = clampToWorkArea(
      { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) },
      area,
      minWidth,
      minHeight,
    );
    const current = win.getBounds();
    if (current.x === next.x && current.y === next.y && current.width === next.width && current.height === next.height) return;
    managedBounds = undefined;
    applyingBounds = true;
    try {
      win.setBounds(next);
    } finally {
      applyingBounds = false;
    }
  }

  function endResize() {
    stopResizeTimer();
    if (!resizeEdge) return;
    resizeEdge = '';
    resizeStart = undefined;
    // 用户亲手调整过尺寸：强制落盘并记下“上次是展开形态”。
    saveBounds(true);
  }

  function startDrag(offsetX, offsetY) {
    if (!win || win.isDestroyed() || dragging || listOpen) return false;
    if (!Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return false;
    dragResizable = win.isResizable();
    if (!dragResizable) win.setResizable(true);
    dragging = { offsetX, offsetY };
    return true;
  }

  function moveDrag() {
    if (!dragging || !win || win.isDestroyed()) return false;
    // 由主进程读取全局 DIP 坐标。混合缩放的屏幕使用同一套坐标。
    const point = screen.getCursorScreenPoint();
    const bounds = win.getBounds();
    const x = Math.round(point.x - dragging.offsetX);
    const y = Math.round(point.y - dragging.offsetY);
    if (x === bounds.x && y === bounds.y) return true;
    dragging.point = point;
    applyingBounds = true;
    try {
      // 拖动中允许跨在两块屏幕上，落下时再收进指针所在屏幕。
      const pinned = pinnedDisplay();
      const next = { ...bounds, x, y };
      win.setBounds(pinned ? clampToWorkArea(
        next, pinned.workArea, expanded ? MIN_WIDTH : COMPACT_MIN_WIDTH, expanded ? MIN_HEIGHT : COMPACT_MIN_HEIGHT,
      ) : next);
    } finally {
      applyingBounds = false;
    }
    return true;
  }

  function endDrag() {
    if (!dragging) return;
    const { point } = dragging;
    dragging = undefined;
    if (!win || win.isDestroyed()) return;
    if (point) {
      const area = (pinnedDisplay() ?? screen.getDisplayNearestPoint(point)).workArea;
      const size = expanded ? expandedSize : compactSize;
      applyBounds(
        { ...win.getBounds(), ...size },
        expanded ? MIN_WIDTH : COMPACT_MIN_WIDTH,
        expanded ? MIN_HEIGHT : COMPACT_MIN_HEIGHT,
        true,
        area,
      );
      saveBounds(true, true);
    }
    if (!dragResizable) win.setResizable(false);
    dragResizable = false;
    if (point) setImmediate(() => {
      if (win && !win.isDestroyed()) updateVisibility();
    });
  }

  // 点击穿透跟随渲染端命中测试：透明 padding 不吃鼠标，卡片本体可交互。
  function applyMousePassthrough() {
    if (!win || win.isDestroyed()) return;
    win.setIgnoreMouseEvents(!interactive, { forward: true });
  }

  function setInteractive(on) {
    const next = on === true;
    if (next === interactive) return;
    interactive = next;
    applyMousePassthrough();
  }

  function setDesktopState(background, nextFullscreen, displayIds = [], nextDesktopWindow = 'visible') {
    const enteredBackground = background && !desktopInBackground;
    if (background !== desktopInBackground) visibilityOverride = undefined;
    desktopInBackground = background;
    desktopWindow = nextDesktopWindow;
    fullscreen = nextFullscreen;
    fullscreenDisplays = displayIds;
    if (enteredBackground) {
      minimizeCycle += 1;
      if (win && !win.isDestroyed() && !locatingWindow) {
        if (listOpen) setProgressList(false);
        // 开启“记住拉取窗口大小”后沿用上次形态；关闭时保持原有的自动收缩。
        if (!displaySettings.rememberSize) setExpanded(false);
      }
    }
    updateVisibility();
    if (ready && win?.isVisible()) publishVisibility();
  }

  function setDisplaySettings(next) {
    const moved = next.displayId !== displaySettings.displayId;
    if (next.pauseUntil !== displaySettings.pauseUntil || next.mode !== displaySettings.mode) visibilityOverride = undefined;
    displaySettings = next;
    if (moved) {
      finishGestures();
      keepInWorkArea();
    }
    updateVisibility();
    if (ready && win?.isVisible()) publishVisibility();
  }

  function setActivity(next) {
    activity = next;
    updateVisibility();
  }

  function toggleVisibility() {
    if (blocksFullscreen()) return;
    visibilityOverride = !wantsVisibility();
    if (visibilityOverride && displaySettings.rememberSize && preferExpanded && !expanded) {
      setExpanded(true);
      return;
    }
    updateVisibility();
  }

  function openOutcome(target) {
    pendingOutcome = target;
    updateVisibility();
  }

  function recoverWindow() {
    const pinned = pinnedDisplay();
    const preferred = pinned ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const other = fullscreen && fullscreenDisplays.includes(preferred.id) && !pinned
      ? screen.getAllDisplays().find((display) => !fullscreenDisplays.includes(display.id)) : undefined;
    const area = (other ?? preferred).workArea;
    finishGestures();
    if (listOpen) setProgressList(false);
    const size = expanded ? expandedSize : compactSize;
    const minWidth = expanded ? MIN_WIDTH : COMPACT_MIN_WIDTH;
    const minHeight = expanded ? MIN_HEIGHT : COMPACT_MIN_HEIGHT;
    const bounds = clampToWorkArea({ ...size, x: area.x + 24, y: area.y + area.height - size.height - 24 }, area, minWidth, minHeight);
    locatingWindow = true;
    if (win && !win.isDestroyed()) {
      applyBounds(bounds, minWidth, minHeight, true, area);
      saveBounds(true, true);
    } else compactPosition = bounds;
    const deferred = blocksFullscreen();
    updateVisibility();
    return { ok: true, deferred };
  }

  function dismiss() {
    locatingWindow = false;
    pendingOutcome = undefined;
    visibilityOverride = false;
    updateVisibility();
  }

  function destroy() {
    stopResizeTimer();
    resizeEdge = '';
    resizeStart = undefined;
    screen.removeListener('display-added', onDisplayChange);
    screen.removeListener('display-metrics-changed', onDisplayChange);
    screen.removeListener('display-removed', onDisplayChange);
    saveBounds();
    win?.destroy();
    win = undefined;
    ready = false;
  }

  readLayout();
  return {
    setDesktopState,
    setDisplaySettings,
    setActivity,
    setInteractive,
    setExpanded,
    toggleVisibility,
    openOutcome,
    recoverWindow,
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
