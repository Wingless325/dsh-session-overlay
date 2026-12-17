import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ROUTE_SEGMENT } from '../shared/constants.ts';
import { desktopReplyTurn } from '../shared/card-reply.ts';
import { readBody, sendJson } from './http.ts';
import { authorizeDesktopRoute } from './desktop-auth.ts';
import type { CardDecision, CardInteraction, InteractionCommand } from '../shared/card-interaction.ts';
import type { HostContext } from './plugin/context.ts';

export type DesktopTarget = {
  sessionId: string;
  callId?: string;
  toolName?: string;
  reason?: string;
  approvalMatch?: boolean;
  question?: { callId?: string; key?: string };
};
const SYNC_PATH = ROUTE_SEGMENT + '/desktop-sync';
const TARGET_TTL = 20_000;
const INTERACTION_TTL = 6_000;
const MAX_SYNC_WAIT = 25_000;

export function createCardDesktop(
  ctx: HostContext,
  log?: { info(message: string): void },
  onSessionViewed?: (sessionId: string, replyKeys: readonly string[]) => void,
) {
  let currentSessionId: string | null = null;
  let sessionTitle = '';
  let selectionRevision = 0;
  const selectionListeners = new Set<() => void>();
  const desktopHeartbeats = new Set<() => void>();
  let connected = false;
  let pending: (DesktopTarget & { id: string; expiresAt: number }) | undefined;
  let lastPoll = 0;
  let heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
  let interactions = new Map<string, CardInteraction>();
  const commands = new Map<string, { command: InteractionCommand; finish: (ok: boolean) => void }>();
  let activePolls = 0;
  const syncWaiters = new Set<() => void>();

  function wakeSyncWaiters() {
    for (const wake of [...syncWaiters]) wake();
  }

  function isConnected(now = Date.now()): boolean {
    return connected && (activePolls > 0 || now - lastPoll < INTERACTION_TTL);
  }

  function hasDeliverable(): boolean {
    return Boolean(pending) || [...commands.values()].some((item) => item.command.expiresAt > Date.now());
  }

  function waitForSyncResult(waitMs: number, res: ServerResponse): Promise<void> {
    if (waitMs <= 0 || hasDeliverable()) return Promise.resolve();
    return new Promise((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        syncWaiters.delete(wake);
        res.off('close', finish);
        resolve();
      };
      const wake = () => finish();
      syncWaiters.add(wake);
      const timer = setTimeout(finish, waitMs);
      res.once('close', finish);
    });
  }

  function notifySelection() {
    selectionRevision += 1;
    for (const listener of selectionListeners) listener();
  }

  function expireConnection() {
    if (!connected || isConnected()) return;
    connected = false;
    interactions.clear();
    for (const active of commands.values()) active.finish(false);
    notifySelection();
  }

  function expireHeartbeat() {
    if (activePolls > 0) return;
    const remaining = INTERACTION_TTL - (Date.now() - lastPoll);
    if (remaining <= 0) expireConnection();
    else heartbeatTimer = setTimeout(expireHeartbeat, remaining).unref();
  }

  ctx.effect(
    () => {
      const unregister = ctx.webServer.register({
        kind: 'exact',
        path: SYNC_PATH,
        auth: 'required',
        handler: async (req: IncomingMessage, res: ServerResponse, peer?: unknown) => {
          if (req.method !== 'POST') {
            sendJson(res, 404, { ok: false });
            return;
          }
          if (!authorizeDesktopRoute(ctx, SYNC_PATH, req, res, peer)) return;
          let counted = false;
          try {
            const body = JSON.parse(await readBody(req, 1024 * 1024));
            if (body?.sessionId !== null && (typeof body?.sessionId !== 'string' || body.sessionId.length > 160)) {
              sendJson(res, 400, { ok: false });
              return;
            }
            const nextId = body.sessionId || null;
            const nextTitle = typeof body.sessionTitle === 'string' ? body.sessionTitle.slice(0, 300) : '';
            if (nextId && Array.isArray(body.viewedReplies)) {
              const keys = body.viewedReplies.slice(0, 60).filter((key: unknown): key is string =>
                typeof key === 'string' && desktopReplyTurn(key) !== undefined);
              if (keys.length) onSessionViewed?.(nextId, keys);
            }
            expireConnection();
            const changed = nextId !== currentSessionId || nextTitle !== sessionTitle || !connected;
            currentSessionId = nextId;
            sessionTitle = nextTitle;
            if (!connected) log?.info('[DSH 会话浮窗] 主窗口同步已连接');
            connected = true;
            lastPoll = Date.now();
            activePolls += 1;
            counted = true;
            clearTimeout(heartbeatTimer);
            heartbeatTimer = undefined;
            if (pending && (pending.id === body.ack || pending.expiresAt <= lastPoll)) pending = undefined;
            if (Array.isArray(body.interactions)) {
              interactions = new Map(body.interactions.map((item: CardInteraction) => [item.sessionId, item]));
            }
            if (body.receipt && typeof body.receipt.ok === 'boolean') {
              const active = commands.get(body.receipt.id);
              if (active && active.command.expiresAt > Date.now()) active.finish(body.receipt.ok);
            }
            if (changed) notifySelection();
            for (const listener of desktopHeartbeats) listener();
            const waitMs = Math.max(0, Math.min(MAX_SYNC_WAIT, Number(body.wait) || 0));
            try {
              await waitForSyncResult(waitMs, res);
            } finally {
              const command = [...commands.values()].find((item) => item.command.expiresAt > Date.now())?.command;
              if (!res.destroyed && !res.writableEnded) {
                sendJson(res, 200, { target: pending ?? null, command: command ?? null }, { 'Cache-Control': 'no-store' });
              }
            }
          } catch {
            if (!res.destroyed && !res.writableEnded) sendJson(res, 400, { ok: false });
          } finally {
            if (counted) {
              activePolls -= 1;
              lastPoll = Date.now();
              clearTimeout(heartbeatTimer);
              heartbeatTimer = setTimeout(expireHeartbeat, INTERACTION_TTL).unref();
            }
          }
        },
      });
      return () => {
        clearTimeout(heartbeatTimer);
        for (const active of commands.values()) active.finish(false);
        unregister?.();
      };
    },
    'DSH 会话浮窗桌面同步',
  );

  function navigate(target: DesktopTarget) {
    const id = randomUUID();
    pending = { ...target, id, expiresAt: Date.now() + TARGET_TTL };
    wakeSyncWaiters();
    return { id, connected: isConnected() };
  }

  function waitForSelection(ready: () => boolean, timeout: number, signal: AbortSignal): Promise<boolean> {
    if (ready() || signal.aborted || timeout <= 0) return Promise.resolve(ready());
    return new Promise((resolve) => {
      const timer = setTimeout(finish, timeout);
      function finish() {
        clearTimeout(timer);
        selectionListeners.delete(wake);
        signal.removeEventListener('abort', finish);
        resolve(ready());
      }
      function wake() {
        if (ready()) finish();
      }
      selectionListeners.add(wake);
      signal.addEventListener('abort', finish, { once: true });
    });
  }

  return {
    selection: () => ({ currentSessionId, sessionTitle, connected: isConnected(), selectionRevision }),
    onSelectionChange(listener: () => void) {
      selectionListeners.add(listener);
      return () => {
        selectionListeners.delete(listener);
      };
    },
    onAuthenticatedHeartbeat(listener: () => void) {
      desktopHeartbeats.add(listener);
      return () => { desktopHeartbeats.delete(listener); };
    },
    waitForSelectionChange(since: number, signal: AbortSignal) {
      return waitForSelection(() => selectionRevision !== since, 4000, signal);
    },
    async select(sessionId: string, signal: AbortSignal) {
      if (!isConnected() || signal.aborted) return false;
      if (sessionId === currentSessionId) return true;
      const { id } = navigate({ sessionId });
      await waitForSelection(() => !isConnected() || currentSessionId === sessionId, 5500, signal);
      const selected = !signal.aborted && isConnected() && currentSessionId === sessionId;
      if (!selected && pending?.id === id) pending = undefined;
      return selected;
    },
    interaction(sessionId: string): CardInteraction | undefined {
      return isConnected() ? interactions.get(sessionId) : undefined;
    },
    async decide(target: CardInteraction, decision: CardDecision): Promise<boolean> {
      if (
        !isConnected() ||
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
        wakeSyncWaiters();
      });
    },
    navigate,
    cancel(id: string) {
      if (pending?.id === id) pending = undefined;
    },
  };
}

export type CardDesktop = ReturnType<typeof createCardDesktop>;
