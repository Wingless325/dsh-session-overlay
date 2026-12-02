export const shortcutModifiers = ['Control', 'Alt', 'Shift', 'Super'] as const;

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

export function normalizeShortcut(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > 80) return undefined;
  const parts = value.split('+');
  const key = parts.pop() ?? '';
  const functionKey = /^F(?:[1-9]|1[0-9]|2[0-4])$/.test(key);
  if (!functionKey && !/^[A-Z0-9]$/.test(key) && !namedKeys.has(key)) return undefined;
  const modifiers = shortcutModifiers.filter((modifier) => parts.includes(modifier));
  if (modifiers.length !== parts.length || (!modifiers.length && !functionKey)) return undefined;
  return [...modifiers, key].join('+');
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
