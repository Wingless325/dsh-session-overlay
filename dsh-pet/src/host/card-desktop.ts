import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ROUTE_SEGMENT } from '../shared/constants.ts';
import { readBody, sendJson } from './http.ts';
import type { HostContext } from './plugin/context.ts';

export type DesktopTarget = {
  sessionId: string;
  callId?: string;
  toolName?: string;
  reason?: string;
  approvalMatch?: boolean;
};
const SYNC_PATH = ROUTE_SEGMENT + '/desktop-sync';
const TARGET_TTL = 20_000;

export function createCardDesktop(ctx: HostContext, log?: { info(message: string): void }) {
  let currentSessionId: string | null = null;
  let connected = false;
  let pending: (DesktopTarget & { id: string; expiresAt: number }) | undefined;

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: SYNC_PATH,
        handler: async (req: IncomingMessage, res: ServerResponse) => {
          const peer = req.socket.remoteAddress;
          const local = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
          const origin = req.headers.origin;
          if (
            !local ||
            (origin && origin !== 'dsh-app://app') ||
            req.method !== 'POST' ||
            req.headers['x-dsh-session-card'] !== 'desktop-v1'
          ) {
            sendJson(res, 404, { ok: false });
            return;
          }
          try {
            const body = JSON.parse(await readBody(req));
            if (body?.sessionId !== null && (typeof body?.sessionId !== 'string' || body.sessionId.length > 160)) {
              sendJson(res, 400, { ok: false });
              return;
            }
            currentSessionId = body.sessionId || null;
            if (!connected) log?.info('[DSH 会话浮窗] 主窗口同步已连接');
            connected = true;
            if (pending && (pending.id === body.ack || pending.expiresAt <= Date.now())) pending = undefined;
            sendJson(res, 200, { target: pending ?? null }, { 'Cache-Control': 'no-store' });
          } catch {
            if (!res.destroyed && !res.writableEnded) sendJson(res, 400, { ok: false });
          }
        },
      }),
    'DSH 会话浮窗桌面同步',
  );

  return {
    selection: () => ({ currentSessionId, connected }),
    navigate(target: DesktopTarget) {
      const id = randomUUID();
      pending = { ...target, id, expiresAt: Date.now() + TARGET_TTL };
      return { id, connected };
    },
    cancel(id: string) {
      if (pending?.id === id) pending = undefined;
    },
  };
}

export type CardDesktop = ReturnType<typeof createCardDesktop>;
