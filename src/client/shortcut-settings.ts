import { ROUTE_SEGMENT } from '../shared/constants.ts';
import { shortcutFromEvent, shortcutLabel, type ShortcutState } from '../shared/card-shortcut.ts';

type ReactApi = typeof import('react');
type SettingsPayload = { ok: boolean; settings?: ShortcutState; reason?: string };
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

async function requestShortcut(accelerator?: string | null, signal?: AbortSignal): Promise<SettingsPayload> {
  const response = await fetch(ROUTE_SEGMENT + '/shortcut-settings', {
    method: accelerator === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-DSH-Session-Card': 'desktop-v1' },
    body: accelerator === undefined ? undefined : JSON.stringify({ accelerator }),
    signal: signal ?? AbortSignal.timeout(8500),
    cache: 'no-store',
  });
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
    busy: '另一次快捷键设置正在保存，请稍后重试。',
    invalid: '这个组合键不受支持，请录入另一个。',
  };

  function ShortcutSettings() {
    const [settings, setSettings] = useState<ShortcutState>();
    const [candidate, setCandidate] = useState<string>();
    const [recording, setRecording] = useState(false);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState({ text: '正在读取快捷键…', error: false });
    const [revision, setRevision] = useState(0);
    const saveRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
      const ctl = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let attempts = 0;
      const load = async () => {
        try {
          const result = await requestShortcut(undefined, ctl.signal);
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

    useEffect(() => {
      if (!recording) return;
      const keyDown = (event: KeyboardEvent) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.repeat || event.isComposing || event.getModifierState('AltGraph')) return;
        if (event.key === 'Escape' && !(event.ctrlKey || event.altKey || event.shiftKey || event.metaKey)) {
          setRecording(false);
          setStatus({ text: '', error: false });
          return;
        }
        if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
        const next = shortcutFromEvent(event);
        if (!next) {
          setStatus({ text: '请按带 Ctrl、Alt、Shift 或 Win 的组合键，也可以单独使用 F1–F24。', error: true });
          return;
        }
        setCandidate(next);
        setRecording(false);
        setStatus({ text: '按保存后生效。', error: false });
      };
      document.addEventListener('keydown', keyDown, true);
      const native = ctx.shortcuts?.recording(true)?.catch(() => undefined);
      return () => {
        document.removeEventListener('keydown', keyDown, true);
        if (native) void native.then(() => ctx.shortcuts?.recording(false)).catch(() => {});
      };
    }, [recording]);

    useEffect(() => {
      if (candidate && !recording) saveRef.current?.focus();
    }, [candidate, recording]);

    async function save(value: string | null) {
      if (busy || !settings) return;
      setBusy(true);
      setStatus({ text: '正在保存…', error: false });
      try {
        const result = await requestShortcut(value);
        if (result.settings) setSettings(result.settings);
        if (!result.ok || !result.settings) {
          setStatus({ text: errors[result.reason ?? ''] || '浮窗服务没有确认修改，请重试。', error: true });
          return;
        }
        setCandidate(undefined);
        setStatus({ text: value === null ? '唤回快捷键已禁用。' : '快捷键已生效。', error: false });
      } catch {
        setStatus({ text: '无法连接浮窗服务，请重试。', error: true });
      } finally {
        setBusy(false);
      }
    }

    const button = (label: string, action: () => void, disabled = false) =>
      h('button', { type: 'button', onClick: action, disabled, style: buttonStyle }, label);
    const busyActions = recording || busy || !settings;
    return h(
      'section',
      { style: { display: 'grid', gap: 12, color: 'var(--dsw-alias-label-primary, inherit)' } },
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
            onClick: () => {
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
