import { ROUTE_SEGMENT } from '../shared/constants.ts';
import { isConversationEnter, isDisplayMode, isNotificationMode, shortcutFromEvent, shortcutLabel, type OverlayChange, type OverlaySettings } from '../shared/card-shortcut.ts';
import { SHORTCUT_SETTINGS_STYLES } from './shortcut-settings-styles.ts';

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

const STYLE_ID = 'dsh-session-overlay-settings-style';

function ensureSettingsStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = SHORTCUT_SETTINGS_STYLES;
  document.head.appendChild(style);
}

const ICONS: Record<string, readonly string[]> = {
  window: [
    'M4 6.5A3.5 3.5 0 0 1 7.5 3h9A3.5 3.5 0 0 1 20 6.5v11a3.5 3.5 0 0 1-3.5 3.5h-9A3.5 3.5 0 0 1 4 17.5z',
    'M4.5 9h15',
    'M8 12.5h8',
    'M8 16h4.5',
  ],
  display: [
    'M4.5 5.5A1.5 1.5 0 0 1 6 4h12a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 18 16H6a1.5 1.5 0 0 1-1.5-1.5z',
    'M9 20h6',
    'M12 16v4',
  ],
  layers: [
    'M12 3.5 4 7.5l8 4 8-4z',
    'm4 12 8 4 8-4',
    'm4 16.5 8 4 8-4',
  ],
  bell: [
    'M18 8.5a6 6 0 0 0-12 0c0 5.5-2.5 6-2.5 8h17c0-2-2.5-2.5-2.5-8',
    'M10 20a2.2 2.2 0 0 0 4 0',
  ],
  keyboard: [
    'M4.5 6.5h15A1.5 1.5 0 0 1 21 8v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16V8a1.5 1.5 0 0 1 1.5-1.5z',
    'M7 10h.01',
    'M10 10h.01',
    'M13 10h.01',
    'M16 10h.01',
    'M7.5 13.5h9',
  ],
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
  ensureSettingsStyles();
  const { createElement: h, useEffect, useRef, useState } = React;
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

    const busyActions = recording || busy || !settings;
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
    const visibilityTone = settings?.visibility === 'visible' ? 'on'
      : settings?.visibility === 'paused' ? 'paused'
      : settings?.visibility === 'fullscreen' ? 'away'
      : 'idle';

    const icon = (name: keyof typeof ICONS, size = 16) => h(
      'svg',
      {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, focusable: false,
      },
      ...ICONS[name].map((d) => h('path', { key: d, d })),
    );
    const chevron = h(
      'svg',
      {
        className: 'dso-chevron', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false,
      },
      h('path', { d: 'm6 9 6 6 6-6' }),
    );
    const selectBox = (select: import('react').ReactElement) => h('div', { className: 'dso-select-wrap' }, select, chevron);
    const row = (title: string, desc: string | undefined, control: import('react').ReactNode) => h(
      'div',
      { className: 'dso-row' },
      h('div', { className: 'dso-row-copy' },
        h('div', { className: 'dso-row-title' }, title),
        desc && h('div', { className: 'dso-row-desc' }, desc),
      ),
      h('div', { className: 'dso-row-control' }, control),
    );
    const switchRow = (
      id: string, title: string, desc: string, checked: boolean,
      onChange: (event: import('react').ChangeEvent<HTMLInputElement>) => void,
    ) => h(
      'label',
      { className: 'dso-row dso-row-switch', htmlFor: id },
      h('div', { className: 'dso-row-copy' },
        h('div', { className: 'dso-row-title' }, title),
        h('div', { className: 'dso-row-desc' }, desc),
      ),
      h('span', { className: 'dso-switch' },
        h('input', {
          id, className: 'dso-switch-input', type: 'checkbox', checked, disabled: busyActions, onChange,
        }),
        h('span', { className: 'dso-switch-track' }, h('span', { className: 'dso-switch-thumb' })),
      ),
    );

    return h(
      'section',
      { className: 'dso-settings' },
      h(
        'header',
        { className: 'dso-hero' },
        h('div', { className: 'dso-hero-mark' }, icon('window', 22)),
        h(
          'div',
          { className: 'dso-hero-copy' },
          h('h2', null, '浮窗显示'),
          h('p', null, '主窗口退到后台时，浮窗按所选模式自动显示。暂停期间可用快捷键手动唤回，Windows 通知仍按各自设置发送。'),
        ),
      ),
      h(
        'div',
        { className: 'dso-statusbar', 'data-tone': visibilityTone },
        h('span', { className: 'dso-status-dot', 'aria-hidden': true }),
        h('span', { className: 'dso-status-text', role: 'status' }, visibilityText ?? '浮窗状态暂不可用'),
        h(
          'button',
          {
            type: 'button',
            className: 'dso-btn dso-btn-soft dso-btn-sm',
            disabled: busyActions,
            onClick: () => void saveUpdate({ recoverWindow: true }, '浮窗已移回屏幕可见区域。'),
          },
          '找回浮窗',
        ),
      ),
      h(
        'section',
        { className: 'dso-card' },
        h('div', { className: 'dso-card-head' }, icon('display', 15), '显示与位置'),
        h(
          'div',
          { className: 'dso-card-body' },
          row(
            '自动显示',
            '主窗口退到后台时，按所选模式自动浮出。',
            selectBox(h('select', {
              className: 'dso-select',
              'aria-label': '自动显示',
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
          ),
          row(
            '暂停自动显示',
            '暂停期间仍可用快捷键手动唤回，Windows 通知照常发送。',
            h('button', {
              type: 'button',
              className: 'dso-btn dso-btn-soft dso-btn-sm',
              disabled: busyActions,
              onClick: () => void saveUpdate(
                { display: { paused: !paused } }, paused ? '已恢复自动显示。' : '已暂停自动显示 30 分钟。',
              ),
            }, paused ? '立即恢复' : '暂停显示 30 分钟'),
            paused && pauseUntil && h('span', { className: 'dso-inline-note' },
              '暂停至 ' + new Date(pauseUntil).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })),
          ),
          row(
            '显示器',
            '指定浮窗出现的屏幕；自动模式会记住上一次的位置。',
            selectBox(h('select', {
              className: 'dso-select',
              'aria-label': '显示器',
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
          ),
        ),
      ),
      h(
        'section',
        { className: 'dso-card' },
        h('div', { className: 'dso-card-head' }, icon('layers', 15), '小窗与记忆'),
        h(
          'div',
          { className: 'dso-card-body' },
          switchRow(
            'dso-privacy-toggle',
            '小窗仅显示状态、用时和数量',
            '隐藏会话标题、思考、工具调用与会话正文，适合公共屏幕。',
            settings?.display.privacy ?? false,
            (event) => void saveUpdate({ display: { privacy: event.currentTarget.checked } }, '小窗隐私设置已更新。'),
          ),
          switchRow(
            'dso-remember-size-toggle',
            '记住拉取窗口大小',
            '开启后，拖拽调整过的浮窗（展开或收缩）在关闭或重启 DSH 后仍保持原来的大小与形态；关闭后恢复为每次退到后台自动收缩。',
            settings?.display.rememberSize ?? true,
            (event) => void saveUpdate({ display: { rememberSize: event.currentTarget.checked } }, '窗口大小记忆已更新。'),
          ),
        ),
      ),
      h(
        'section',
        { className: 'dso-card' },
        h('div', { className: 'dso-card-head' }, icon('bell', 15), 'Windows 通知'),
        h(
          'div',
          { className: 'dso-card-body' },
          row(
            '通知方式',
            '选择哪些事件会触发 Windows 系统通知。',
            selectBox(h('select', {
              className: 'dso-select',
              'aria-label': 'Windows 通知',
              disabled: busyActions,
              value: settings?.display.notificationMode ?? 'off',
              onChange: (event: import('react').ChangeEvent<HTMLSelectElement>) => {
                const value = event.currentTarget.value;
                if (isNotificationMode(value)) void saveUpdate({ display: { notificationMode: value } }, '通知模式已更新。');
              },
            },
            h('option', { value: 'off' }, '关闭'),
            h('option', { value: 'important' }, '仅待授权、待回答和失败'),
            h('option', { value: 'followed' }, '仅关注任务'))),
          ),
          row(
            '测试通知',
            '发送一条测试通知，确认 Windows 通知设置是否生效。',
            h('button', {
              type: 'button',
              className: 'dso-btn dso-btn-sm',
              disabled: busyActions,
              onClick: () => void saveUpdate({ testNotification: true }, 'Windows 已显示测试通知。'),
            }, '发送测试通知'),
          ),
        ),
      ),
      h(
        'section',
        { className: 'dso-card' },
        h('div', { className: 'dso-card-head' }, icon('keyboard', 15), '唤回快捷键'),
        h(
          'div',
          { className: 'dso-card-body' },
          h(
            'div',
            { className: 'dso-shortcut-hero' },
            settings && h(
              'kbd',
              {
                className: 'dso-kbd',
                'aria-label': candidate ? '待保存的快捷键' : '当前快捷键',
              },
              shortcutLabel(candidate ?? settings.accelerator),
            ),
            h('p', { className: 'dso-shortcut-desc' }, '按一下显示会话浮窗，再按一下隐藏。DSH 主窗口开着时也可以用。'),
          ),
          h(
            'div',
            { className: 'dso-actions' },
            h(
              'button',
              {
                type: 'button',
                className: recording ? 'dso-btn dso-btn-danger'
                  : (!candidate ? 'dso-btn dso-btn-primary' : 'dso-btn'),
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
            candidate && h(
              'button',
              {
                type: 'button',
                ref: saveRef,
                className: 'dso-btn dso-btn-primary',
                disabled: busyActions,
                onClick: () => void save(candidate),
              },
              '保存',
            ),
            h('button', {
              type: 'button',
              className: 'dso-btn',
              disabled: busyActions || settings?.accelerator === null,
              onClick: () => void save(null),
            }, '禁用'),
            h('button', {
              type: 'button',
              className: 'dso-btn',
              disabled: busyActions,
              onClick: () => {
                if (settings) void save(settings.defaultAccelerator);
              },
            }, '恢复默认'),
            !settings && status.error && h('button', {
              type: 'button',
              className: 'dso-btn dso-btn-soft',
              onClick: () => setRevision(revision + 1),
            }, '重试'),
          ),
          settings?.accelerator && !settings.active && !recording && h(
            'p',
            { className: 'dso-hint' },
            '当前快捷键未注册，可重新录制或恢复默认。',
          ),
        ),
      ),
      h(
        'p',
        {
          role: 'status',
          'data-error': status.error,
          className: 'dso-save-note',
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
