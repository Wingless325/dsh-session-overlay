import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ROUTE_SEGMENT } from '../shared/constants.ts';
import {
  isDisplayId,
  isDisplayMode,
  isOverlayVisibility,
  isNotificationMode,
  normalizeShortcut,
  type DisplayChange,
  type OverlayChange,
  type OverlaySettings,
  type OverlayVisibility,
} from '../shared/card-shortcut.ts';
import type { HostContext } from './plugin/context.ts';
import { readBody, sendJson } from './http.ts';

const SETTINGS_PATH = ROUTE_SEGMENT + '/shortcut-settings';
const POLL_MS = 12_000;
const COMMAND_MS = 7_000;
type Command = OverlayChange & { id: string; expiresAt: number };
type Fault = 'busy' | 'unavailable' | 'conflict' | 'save' | 'invalid' | 'notification-unavailable';
type Result = { ok: true; settings: OverlaySettings; deferred?: boolean } | { ok: false; reason: Fault; settings?: OverlaySettings };

function displayChange(raw: unknown): DisplayChange | undefined {
  if (!raw || typeof raw !== 'object' || Object.keys(raw).length !== 1) return;
  const value = raw as Record<string, unknown>;
  if (isDisplayMode(value.mode)) return { mode: value.mode };
  if (typeof value.paused === 'boolean') return { paused: value.paused };
  if (value.displayId === null || isDisplayId(value.displayId)) return { displayId: value.displayId };
  if (typeof value.privacy === 'boolean') return { privacy: value.privacy };
  if (isNotificationMode(value.notificationMode)) return { notificationMode: value.notificationMode };
  if (typeof value.followNotifications === 'boolean') return { notificationMode: value.followNotifications ? 'followed' : 'off' };
}

export function createCardShortcut(ctx: HostContext) {
  let settings: OverlaySettings | undefined;
  let visibility: OverlayVisibility | undefined;
  let reportedAt = 0;
  let pending: { command: Command; finish: (result: Result) => void } | undefined;
  const pollers = new Set<() => void>();

  const wake = () => {
    for (const poller of pollers) poller();
  };
  const current = () => (settings && Date.now() - reportedAt <= POLL_MS * 2 ? { ...settings, visibility } : undefined);

  function change(update: OverlayChange): Promise<Result> {
    if (pending) return Promise.resolve({ ok: false, reason: 'busy', settings });
    if (!current()) return Promise.resolve({ ok: false, reason: 'unavailable' });
    const command = { ...update, id: randomUUID(), expiresAt: Date.now() + COMMAND_MS };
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
          const display = displayChange(body?.display);
          const accelerator = normalizeShortcut(body?.accelerator);
          const update = body?.testNotification === true && Object.keys(body).length === 1
            ? { testNotification: true as const }
            : body?.recoverWindow === true && Object.keys(body).length === 1 ? { recoverWindow: true as const }
            : display ? { display } : accelerator === undefined ? undefined : { accelerator };
          if (!update) {
            sendJson(res, 400, { ok: false, reason: 'invalid' }, headers);
            return;
          }
          sendJson(res, 200, await change(update), headers);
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
  }, 'DSH 会话浮窗设置');

  return {
    async sync(raw: string | undefined) {
      const report = JSON.parse(raw ?? 'null');
      if (isOverlayVisibility(report?.visibility)) {
        visibility = report.visibility;
        return { ok: true };
      }
      const accelerator = normalizeShortcut(report?.settings?.accelerator);
      const defaultAccelerator = normalizeShortcut(report?.settings?.defaultAccelerator);
      if (accelerator === undefined || !defaultAccelerator || typeof report.settings.active !== 'boolean') return {};
      const display = report.settings.display;
      const monitors = Array.isArray(report.settings.displays) ? report.settings.displays : [];
      settings = {
        accelerator,
        defaultAccelerator,
        active: report.settings.active,
        visibility,
        display: {
          mode: isDisplayMode(display?.mode) ? display.mode : 'background',
          pauseUntil: Number.isSafeInteger(display?.pauseUntil) && display.pauseUntil > Date.now() ? display.pauseUntil : null,
          displayId: isDisplayId(display?.displayId) ? display.displayId : null,
          privacy: display?.privacy === true,
          notificationMode: isNotificationMode(display?.notificationMode) ? display.notificationMode : display?.followNotifications === true ? 'followed' : 'off',
        },
        displays: monitors.slice(0, 24).flatMap((monitor: { id?: unknown; label?: unknown; primary?: unknown } | null) =>
          monitor && isDisplayId(monitor.id) && typeof monitor.label === 'string'
            ? [{ id: monitor.id, label: monitor.label.slice(0, 100), primary: monitor.primary === true }]
            : [],
        ),
      };
      reportedAt = Date.now();
      if (pending && report.receipt?.id === pending.command.id) {
        pending.finish(
          report.receipt.ok === true
            ? { ok: true, settings, ...(report.receipt.deferred === true ? { deferred: true } : {}) }
            : {
                ok: false,
                reason: report.receipt.reason === 'save' || report.receipt.reason === 'invalid' ||
                  report.receipt.reason === 'notification-unavailable' ? report.receipt.reason : 'conflict',
                settings,
              },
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
