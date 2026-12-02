const kind = 'assistant-step';
const prefix = String(kind.length) + ':' + kind;

export function desktopReplyKey(turn: unknown, step: unknown): string | undefined {
  if (typeof turn !== 'number' || typeof step !== 'number' ||
    !Number.isSafeInteger(turn) || !Number.isSafeInteger(step) || turn < 0 || step < 0) return undefined;
  return prefix + turn + ':' + step;
}

export function desktopReplyTurn(key: unknown): string | undefined {
  if (typeof key !== 'string' || !key.startsWith(prefix) || key.length > 50) return undefined;
  const indices = /^(0|[1-9]\d*):(0|[1-9]\d*)$/.exec(key.slice(prefix.length));
  return indices && Number.isSafeInteger(Number(indices[1])) && Number.isSafeInteger(Number(indices[2]))
    ? indices[1] : undefined;
}
