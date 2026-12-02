import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ROUTE_SEGMENT } from '../shared/constants.ts';
import { readBody, sendJson } from './http.ts';
import type { CardDecision, CardInteraction, InteractionCommand } from '../shared/card-interaction.ts';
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
const INTERACTION_TTL = 6_000;

export function createCardDesktop(ctx: HostContext, log?: { info(message: string): void }) {
  let currentSessionId: string | null = null;
  let connected = false;
  let pending: (DesktopTarget & { id: string; expiresAt: number }) | undefined;
  let lastPoll = 0;
  let interactions = new Map<string, CardInteraction>();
  const commands = new Map<string, { command: InteractionCommand; finish: (ok: boolean) => void }>();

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
            lastPoll = Date.now();
            if (Array.isArray(body.interactions)) {
              interactions = new Map(body.interactions.map((item: CardInteraction) => [item.sessionId, item]));
            }
            if (body.receipt && typeof body.receipt.ok === 'boolean') {
              const active = commands.get(body.receipt.id);
              if (active && active.command.expiresAt > Date.now()) active.finish(body.receipt.ok);
            }
            const command = [...commands.values()].find((item) => item.command.expiresAt > Date.now())?.command;
            sendJson(res, 200, { target: pending ?? null, command: command ?? null }, { 'Cache-Control': 'no-store' });
          } catch {
            if (!res.destroyed && !res.writableEnded) sendJson(res, 400, { ok: false });
          }
        },
      }),
    'DSH 会话浮窗桌面同步',
  );

  return {
    selection: () => ({ currentSessionId, connected }),
    interaction(sessionId: string): CardInteraction | undefined {
      return Date.now() - lastPoll <= INTERACTION_TTL ? interactions.get(sessionId) : undefined;
    },
    async decide(target: CardInteraction, decision: CardDecision): Promise<boolean> {
      if (
        Date.now() - lastPoll > INTERACTION_TTL ||
        [...commands.values()].some(({ command }) => command.target.sessionId === target.sessionId)
      )
        return false;
      const command = { id: randomUUID(), target, decision, expiresAt: Date.now() + INTERACTION_TTL };
      return new Promise<boolean>((resolve) => {
        const finish = (ok: boolean) => {
          clearTimeout(timer);
          commands.delete(command.id);
          if (ok && interactions.get(target.sessionId)?.key === target.key) interactions.delete(target.sessionId);
          resolve(ok);
        };
        const timer = setTimeout(() => finish(false), INTERACTION_TTL);
        commands.set(command.id, { command, finish });
      });
    },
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
