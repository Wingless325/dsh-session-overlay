export const shortcutModifiers = ['Control', 'Alt', 'Shift', 'Super'] as const;

const conversationEnter = /^(?:(?:Control|Shift|Super)\+)?Enter$/;

export function isConversationEnter(value: string): boolean {
  return conversationEnter.test(value);
}

const namedKeys = new Set([
  'Space',
  'Tab',
  'Enter',
  'Escape',
  'Backspace',
  'Delete',
  'Insert',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Up',
  'Down',
  'Left',
  'Right',
  'Plus',
]);

export type ShortcutState = { accelerator: string | null; defaultAccelerator: string; active: boolean };


export const displayModes = ['background', 'running', 'pending'] as const;
export type DisplayMode = (typeof displayModes)[number];
const notificationModes = ['off', 'important', 'followed'] as const;
export type NotificationMode = (typeof notificationModes)[number];
export function isNotificationMode(value: unknown): value is NotificationMode {
  return notificationModes.some((mode) => mode === value);
}

export type DisplaySettings = { mode: DisplayMode; pauseUntil: number | null; displayId: string | null; privacy: boolean; notificationMode: NotificationMode; rememberSize: boolean };
export type DisplayChange = { mode: DisplayMode } | { paused: boolean } | { displayId: string | null } | { privacy: boolean } | { notificationMode: NotificationMode } | { rememberSize: boolean };
const overlayVisibilityValues = ['visible', 'paused', 'fullscreen', 'desktop-active', 'dismissed', 'waiting-running', 'waiting-pending'] as const;
export type OverlayVisibility = (typeof overlayVisibilityValues)[number];

export function isOverlayVisibility(value: unknown): value is OverlayVisibility {
  return overlayVisibilityValues.some((status) => status === value);
}

export type OverlaySettings = ShortcutState & {
  visibility?: OverlayVisibility;
  display: DisplaySettings;
  displays: { id: string; label: string; primary: boolean }[];
};
export type OverlayChange = { accelerator: string | null } | { display: DisplayChange } | { testNotification: true } | { recoverWindow: true };

export function isDisplayMode(value: unknown): value is DisplayMode {
  return displayModes.some((mode) => mode === value);
}

export function isDisplayId(value: unknown): value is string {
  return typeof value === 'string' && /^-?\d{1,12}$/.test(value);
}

export function normalizeShortcut(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > 80) return undefined;
  const parts = value.split('+');
  const key = parts.pop() ?? '';
  const functionKey = /^F(?:[1-9]|1[0-9]|2[0-4])$/.test(key);
  if (!functionKey && !/^[A-Z0-9]$/.test(key) && !namedKeys.has(key)) return undefined;
  const modifiers = shortcutModifiers.filter((modifier) => parts.includes(modifier));
  if (modifiers.length !== parts.length || (!modifiers.length && !functionKey)) return undefined;
  const normalized = [...modifiers, key].join('+');
  return isConversationEnter(normalized) ? undefined : normalized;
}

export function shortcutFromEvent(event: KeyboardEvent): string | undefined {
  const names = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', '+': 'Plus' };
  const digit = /^Digit([0-9])$/.exec(event.code)?.[1];
  const key =
    digit ??
    names[event.key as keyof typeof names] ??
    (/^[a-z]$/i.test(event.key) ? event.key.toUpperCase() : event.key);
  return (
    normalizeShortcut(
      [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Super', key]
        .filter(Boolean)
        .join('+'),
    ) ?? undefined
  );
}

export function shortcutLabel(value: string | null): string {
  return (
    value
      ?.split('+')
      .map((token) => (token === 'Control' ? 'Ctrl' : token === 'Super' ? 'Win' : token))
      .join(' + ') ?? '已禁用'
  );
}
