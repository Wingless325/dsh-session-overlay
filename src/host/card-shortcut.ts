import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ROUTE_SEGMENT } from '../shared/constants.ts';
import { normalizeShortcut, type ShortcutState } from '../shared/card-shortcut.ts';
import type { HostContext } from './plugin/context.ts';
import { readBody, sendJson } from './http.ts';

const SETTINGS_PATH = ROUTE_SEGMENT + '/shortcut-settings';
const POLL_MS = 12_000;
const COMMAND_MS = 7_000;
type Command = { id: string; accelerator: string | null; expiresAt: number };
type Fault = 'busy' | 'unavailable' | 'conflict' | 'save';
type Result = { ok: true; settings: ShortcutState } | { ok: false; reason: Fault; settings?: ShortcutState };

export function createCardShortcut(ctx: HostContext) {
  let settings: ShortcutState | undefined;
  let reportedAt = 0;
  let pending: { command: Command; finish: (result: Result) => void } | undefined;
  const pollers = new Set<() => void>();

  const wake = () => {
    for (const poller of pollers) poller();
  };
  const current = () => (Date.now() - reportedAt <= POLL_MS * 2 ? settings : undefined);

  function change(accelerator: string | null): Promise<Result> {
    if (pending) return Promise.resolve({ ok: false, reason: 'busy', settings });
    if (!current()) return Promise.resolve({ ok: false, reason: 'unavailable' });
    const command = { id: randomUUID(), accelerator, expiresAt: Date.now() + COMMAND_MS };
    return new Promise((resolve) => {
      const timer = setTimeout(() => finish({ ok: false, reason: 'unavailable', settings }), COMMAND_MS);
      function finish(result: Result) {
        clearTimeout(timer);
        pending = undefined;
        resolve(result);
      }
      pending = { command, finish };
      wake();
    });
  }

  ctx.effect(() => {
    const stop = ctx.webServer.register({
      kind: 'exact',
      path: SETTINGS_PATH,
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        const peer = req.socket.remoteAddress;
        const local = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
        if (
          !local ||
          (req.headers.origin && req.headers.origin !== 'dsh-app://app') ||
          req.headers['x-dsh-session-card'] !== 'desktop-v1'
        ) {
          sendJson(res, 404, { ok: false });
          return;
        }
        const headers = { 'Cache-Control': 'no-store' };
        if (req.method === 'GET') {
          const value = current();
          sendJson(res, 200, value ? { ok: true, settings: value } : { ok: false, reason: 'unavailable' }, headers);
          return;
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false }, headers);
          return;
        }
        try {
          const body = JSON.parse(await readBody(req));
          const accelerator = normalizeShortcut(body?.accelerator);
          if (accelerator === undefined) {
            sendJson(res, 400, { ok: false, reason: 'invalid' }, headers);
            return;
          }
          sendJson(res, 200, await change(accelerator), headers);
        } catch {
          if (!res.destroyed && !res.writableEnded) sendJson(res, 400, { ok: false, reason: 'invalid' }, headers);
        }
      },
    });
    return () => {
      stop();
      pending?.finish({ ok: false, reason: 'unavailable' });
      wake();
    };
  }, 'DSH 浮窗快捷键设置');

  return {
    async sync(raw: string | undefined) {
      const report = JSON.parse(raw ?? 'null');
      const accelerator = normalizeShortcut(report?.settings?.accelerator);
      const defaultAccelerator = normalizeShortcut(report?.settings?.defaultAccelerator);
      if (accelerator === undefined || !defaultAccelerator || typeof report.settings.active !== 'boolean') return {};
      settings = { accelerator, defaultAccelerator, active: report.settings.active };
      reportedAt = Date.now();
      if (pending && report.receipt?.id === pending.command.id) {
        pending.finish(
          report.receipt.ok === true
            ? { ok: true, settings }
            : { ok: false, reason: report.receipt.reason === 'save' ? 'save' : 'conflict', settings },
        );
      }
      if (!pending)
        await new Promise<void>((resolve) => {
          const timer = setTimeout(finish, POLL_MS);
          function finish() {
            clearTimeout(timer);
            pollers.delete(finish);
            resolve();
          }
          pollers.add(finish);
        });
      return { command: pending?.command ?? null };
    },
  };
}
