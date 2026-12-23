import { ROUTE_SEGMENT } from '../shared/constants.ts';
import { isConversationEnter, isDisplayMode, isNotificationMode, shortcutFromEvent, shortcutLabel, type OverlayChange, type OverlaySettings } from '../shared/card-shortcut.ts';

type ReactApi = typeof import('react');
type SettingsPayload = { ok: boolean; settings?: OverlaySettings; reason?: string; deferred?: boolean };
type ShortcutSettingsContext = {
  slots: {
    inject(slot: string, setup: () => () => void): void;
    register(
      options: { name: string; id: string; order: number; label: () => string },
      component: () => import('react').ReactElement,
    ): () => void;
  };
  shortcuts?: { recording(active: boolean): Promise<void> };
};

async function requestSettings(update?: OverlayChange, signal?: AbortSignal): Promise<SettingsPayload> {
  const timeout = AbortSignal.timeout(update === undefined ? 3500 : 8500);
  const response = await fetch(ROUTE_SEGMENT + '/shortcut-settings', {
    method: update === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-DSH-Session-Card': 'desktop-v1' },
    body: update === undefined ? undefined : JSON.stringify(update),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('settings request failed: ' + response.status);
  return (await response.json()) as SettingsPayload;
}

export function registerShortcutSettings(ctx: ShortcutSettingsContext, React: ReactApi): void {
  const { createElement: h, useEffect, useRef, useState } = React;
  const alternate = 'var(--dsw-alias-label-secondary, #aeb3ba)';
  const buttonStyle = {
    font: 'inherit',
    color: 'inherit',
    background: 'transparent',
    border: '1px solid var(--dsw-alias-border-secondary, #656a70)',
    borderRadius: 'var(--dsw-radius-md, 6px)',
    padding: '4px 10px',
  };
  const errors: Record<string, string> = {
    conflict: '这个组合键已被系统或其他程序占用，当前快捷键仍然有效。',
    save: '无法保存快捷键，请重试。',
    busy: '另一次浮窗设置正在保存，请稍后重试。',
    invalid: '浮窗不支持这项设置，请重新选择。',
    'notification-unavailable': 'Windows 没有确认显示测试通知，请检查系统通知设置。',
  };

  function ShortcutSettings() {
    const [settings, setSettings] = useState<OverlaySettings>();
    const [candidate, setCandidate] = useState<string>();
    const [recording, setRecording] = useState(false);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState({ text: '正在读取快捷键…', error: false });
    const [revision, setRevision] = useState(0);
    const saveRef = useRef<HTMLButtonElement>(null);
    const nativeRecording = useRef(Promise.resolve());

    useEffect(() => {
      const ctl = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let attempts = 0;
      const load = async () => {
        try {
          const result = await requestSettings(undefined, ctl.signal);
          if (!result.ok || !result.settings) throw new Error();
          if (ctl.signal.aborted) return;
          setSettings(result.settings);
          setStatus({ text: '', error: false });
        } catch {
          if (ctl.signal.aborted) return;
          if (attempts++ < 5) timer = setTimeout(load, 550);
          else setStatus({ text: '浮窗服务暂时未连接，请重试。', error: true });
        }
      };
      void load();
      return () => {
        ctl.abort();
        clearTimeout(timer);
      };
    }, [revision]);

    function cancelRecording(): void {
      setRecording(false);
      setStatus({ text: '', error: false });
    }

    function captureShortcut(event: import('react').KeyboardEvent<HTMLButtonElement>): void {
      if (!recording || (event.key === 'Tab' && !(event.ctrlKey || event.altKey || event.metaKey))) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || event.nativeEvent.isComposing || event.getModifierState('AltGraph')) return;
      if (event.key === 'Escape' && !(event.ctrlKey || event.altKey || event.shiftKey || event.metaKey)) {
        cancelRecording();
        return;
      }
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
      const next = shortcutFromEvent(event.nativeEvent);
      if (!next) {
        const modifiers = [event.ctrlKey && 'Control', event.shiftKey && 'Shift', event.metaKey && 'Super'];
        if (!event.altKey && isConversationEnter([...modifiers, event.key].filter(Boolean).join('+'))) {
          setStatus({ text: '这个回车键用于 DSH 输入框，请换一个唤回快捷键。', error: true });
          return;
        }
        setStatus({ text: '请按带 Ctrl、Alt、Shift 或 Win 的组合键，也可以单独使用 F1–F24。', error: true });
        return;
      }
      setCandidate(next);
      setRecording(false);
      setStatus({ text: '按保存后生效。', error: false });
    }

    useEffect(() => {
      if (!recording) return;
      const updateNative = (active: boolean) => {
        nativeRecording.current = nativeRecording.current
          .then(() => ctx.shortcuts?.recording(active))
          .catch(() => undefined);
      };
      updateNative(true);
      window.addEventListener('blur', cancelRecording);
      return () => {
        window.removeEventListener('blur', cancelRecording);
        updateNative(false);
      };
    }, [recording]);

    useEffect(() => {
      if (candidate && !recording) saveRef.current?.focus();
    }, [candidate, recording]);

    const pauseUntil = settings?.display.pauseUntil;
    const paused = Boolean(pauseUntil && pauseUntil > Date.now());

    useEffect(() => {
      if (!pauseUntil) return;
      const timer = setTimeout(() => {
        setSettings((current) => current?.display.pauseUntil === pauseUntil
          ? { ...current, display: { ...current.display, pauseUntil: null } }
          : current);
      }, Math.max(1, pauseUntil - Date.now()));
      return () => clearTimeout(timer);
    }, [pauseUntil]);

    useEffect(() => {
      const ctl = new AbortController();
      const timer = setInterval(async () => {
        try {
          const result = await requestSettings(undefined, ctl.signal);
          if (ctl.signal.aborted) return;
          const remote = result.ok ? result.settings : undefined;
          setSettings((current) => remote
            ? current
              ? { ...current, displays: remote.displays ?? current.displays, visibility: remote.visibility ?? current.visibility }
              : remote
            : current && { ...current, visibility: undefined });
        } catch {
          if (!ctl.signal.aborted) setSettings((current) => current && { ...current, visibility: undefined });
        }
      }, 2500);
      return () => { ctl.abort(); clearInterval(timer); };
    }, []);

    async function saveUpdate(update: OverlayChange, message: string) {
      if (busy || !settings) return;
      setBusy(true);
      setStatus({ text: 'testNotification' in update ? '正在发送测试通知…' :
        'recoverWindow' in update ? '正在找回浮窗…' : '正在保存…', error: false });
      try {
        const result = await requestSettings(update);
        if (result.settings) setSettings(result.settings);
        if (!result.ok || !result.settings) {
          setStatus({ text: errors[result.reason ?? ''] || '浮窗服务没有确认修改，请重试。', error: true });
          return;
        }
        if ('accelerator' in update) setCandidate(undefined);
        setStatus({ text: result.deferred ? '已定位浮窗，目标屏退出全屏后会显示。' : message, error: false });
      } catch {
        setStatus({ text: '无法连接浮窗服务，请重试。', error: true });
      } finally {
        setBusy(false);
      }
    }

    function save(value: string | null) {
      return saveUpdate({ accelerator: value }, value === null ? '唤回快捷键已禁用。' : '快捷键已生效。');
    }

    const button = (label: string, action: () => void, disabled = false) =>
      h('button', { type: 'button', onClick: action, disabled, style: buttonStyle }, label);
    const busyActions = recording || busy || !settings;
    const rowStyle = { display: 'flex', flexWrap: 'wrap' as const, gap: 8, alignItems: 'center' };
    const selectStyle = { ...buttonStyle, background: 'var(--dsw-alias-background-primary, #26282c)' };
    const disconnectedScreen = settings?.display.displayId && !settings.displays.some((d) => d.id === settings.display.displayId);
    const visibilityText = settings?.visibility && {
      visible: '浮窗正在显示',
      paused: '自动显示已暂停',
      fullscreen: '浮窗所在屏幕正全屏显示，浮窗已避让',
      'desktop-active': '主窗口在前台，自动浮窗已收起',
      dismissed: '浮窗已手动收起',
      'waiting-running': '仅任务运行时显示，当前没有运行中的任务',
      'waiting-pending': '仅待处理时显示，当前没有待回答或待授权的请求',
    }[settings.visibility];
    return h(
      'section',
      { style: { display: 'grid', gap: 12, color: 'var(--dsw-alias-label-primary, inherit)' } },
      h('h2', { style: { fontSize: 16, margin: 0, fontWeight: 600 } }, '浮窗显示'),
      h('p', { style: { margin: 0, color: alternate } }, '主窗口退到后台时，浮窗按所选模式自动显示。暂停期间可用快捷键手动唤回，Windows 通知仍按各自设置发送。'),
      h('div', { style: rowStyle },
        h('p', { role: 'status', style: { margin: 0, color: alternate } }, visibilityText ?? '浮窗状态暂不可用'),
        button('找回浮窗', () => void saveUpdate({ recoverWindow: true }, '浮窗已移回屏幕可见区域。'), busyActions),
      ),
      h('label', { style: rowStyle }, '自动显示', h('select', {
        style: selectStyle,
        disabled: busyActions,
        value: settings?.display.mode ?? 'background',
        onChange: (event: import('react').ChangeEvent<HTMLSelectElement>) => {
          const value = event.currentTarget.value;
          if (isDisplayMode(value)) void saveUpdate({ display: { mode: value } }, '显示模式已更新。');
        },
      },
      h('option', { value: 'background' }, '主窗口退到后台时显示'),
      h('option', { value: 'running' }, '仅任务运行时显示'),
      h('option', { value: 'pending' }, '仅待回答或授权时显示'))),
      h('div', { style: rowStyle },
        button(paused ? '立即恢复' : '暂停显示 30 分钟', () => void saveUpdate(
          { display: { paused: !paused } }, paused ? '已恢复自动显示。' : '已暂停自动显示 30 分钟。',
        ), busyActions),
        paused && pauseUntil && h('span', { style: { color: alternate } },
          '暂停至 ' + new Date(pauseUntil).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })),
      ),
      h('label', { style: rowStyle }, '显示器', h('select', {
        style: selectStyle,
        disabled: busyActions,
        value: settings?.display.displayId ?? '',
        onChange: (event: import('react').ChangeEvent<HTMLSelectElement>) => void saveUpdate(
          { display: { displayId: event.currentTarget.value || null } }, '浮窗显示器已更新。',
        ),
      },
      h('option', { value: '' }, '自动（记住上次位置）'),
      disconnectedScreen && h('option', { value: settings?.display.displayId }, '所选显示器未连接'),
      ...(settings?.displays ?? []).map((display) => h('option', { key: display.id, value: display.id },
        display.label + (display.primary ? ' · 主屏' : ''),
      )))),
      h('label', { style: rowStyle },
        h('input', {
          type: 'checkbox',
          checked: settings?.display.privacy ?? false,
          disabled: busyActions,
          onChange: (event: import('react').ChangeEvent<HTMLInputElement>) => void saveUpdate(
            { display: { privacy: event.currentTarget.checked } }, '小窗隐私设置已更新。',
          ),
        }),
        '小窗仅显示状态、用时和数量',
      ),
      h('label', { style: rowStyle }, 'Windows 通知', h('select', {
        style: selectStyle,
        disabled: busyActions,
        value: settings?.display.notificationMode ?? 'off',
        onChange: (event: import('react').ChangeEvent<HTMLSelectElement>) => {
          const value = event.currentTarget.value;
          if (isNotificationMode(value)) void saveUpdate({ display: { notificationMode: value } }, '通知模式已更新。');
        },
      }, h('option', { value: 'off' }, '关闭'),
      h('option', { value: 'important' }, '仅待授权、待回答和失败'),
      h('option', { value: 'followed' }, '仅关注任务'))),
      h('div', { style: rowStyle }, button('发送测试通知', () => void saveUpdate(
        { testNotification: true }, 'Windows 已显示测试通知。',
      ), busyActions)),
      h('h2', { style: { fontSize: 16, margin: 0, fontWeight: 600 } }, '唤回快捷键'),
      h(
        'p',
        { style: { margin: 0, color: alternate } },
        '按一下显示会话浮窗，再按一下隐藏。DSH 主窗口开着时也可以用。',
      ),
      h(
        'div',
        { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 } },
        settings &&
          h(
            'kbd',
            {
              'aria-label': candidate ? '待保存的快捷键' : '当前快捷键',
              style: { ...buttonStyle, fontVariantNumeric: 'tabular-nums' },
            },
            shortcutLabel(candidate ?? settings.accelerator),
          ),
        h(
          'button',
          {
            type: 'button',
            style: buttonStyle,
            disabled: busy || !settings,
            onKeyDown: captureShortcut,
            onBlur: () => { if (recording) cancelRecording(); },
            onClick: (event: import('react').MouseEvent<HTMLButtonElement>) => {
              event.currentTarget.focus();
              setRecording(!recording);
              setCandidate(undefined);
              setStatus({ text: recording ? '' : '请按下组合键，Esc 取消。', error: false });
            },
          },
          recording ? '取消录制' : '录制快捷键',
        ),
        candidate &&
          h(
            'button',
            {
              type: 'button',
              ref: saveRef,
              style: buttonStyle,
              disabled: busyActions,
              onClick: () => void save(candidate),
            },
            '保存',
          ),
        button('禁用', () => void save(null), busyActions || settings?.accelerator === null),
        button(
          '恢复默认',
          () => {
            if (settings) void save(settings.defaultAccelerator);
          },
          busyActions,
        ),
        !settings && status.error && button('重试', () => setRevision(revision + 1)),
      ),
      settings?.accelerator &&
        !settings.active &&
        !recording &&
        h('p', { style: { margin: 0, color: alternate } }, '当前快捷键未注册，可重新录制或恢复默认。'),
      h(
        'p',
        {
          role: 'status',
          'data-error': status.error,
          style: {
            margin: 0,
            minHeight: '1.5em',
            color: status.error ? 'var(--dsw-alias-label-error, #cf535b)' : alternate,
          },
        },
        status.text,
      ),
    );
  }

  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: 'dsh-session-overlay',
        order: 90,
        label: () => '会话浮窗',
      },
      ShortcutSettings,
    ),
  );
}
