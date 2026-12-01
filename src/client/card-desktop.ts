import { ROUTE_SEGMENT } from '../shared/constants.ts';

type SessionRow = { id: string; retainedBy?: { mainView?: number }; origin?: string };
type PendingApproval = { kind: string; key: string; toolName: string; callId?: string; reason?: string };
type Navigation = {
  id: string;
  sessionId: string;
  callId?: string;
  toolName?: string;
  reason?: string;
  approvalMatch?: boolean;
  expiresAt: number;
};
type ClientContext = {
  sessions: {
    list: { getSnapshot(): { byId: Record<string, SessionRow> }; subscribe(fn: () => void): () => void };
  };
  uiSession: {
    sessionStatus: {
      getSnapshot(): ReadonlyMap<string, { pendingInteraction?: PendingApproval }>;
      subscribe(fn: () => void): () => void;
    };
  };
  uiWorkspace: { openSession(sessionId: string): void };
  effect(fn: () => () => void, label: string): void;
};

declare const window: Window & {
  dshDesktop?: { protocolVersion?: number };
  __ModuleLoader__: { load(info: { id: string; factory: () => unknown }): void };
};

function apply(ctx: ClientContext): void {
  if (location.protocol !== 'dsh-app:' || location.hostname !== 'app' || !window.dshDesktop?.protocolVersion) return;
  ctx.effect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    let inFlight = false;
    let again = false;
    let ack: string | undefined;
    let navigating: string | undefined;
    let approvalObserver: MutationObserver | undefined;
    let approvalTimer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribeApproval: (() => void) | undefined;
    let lastSent: string | null | undefined;

    function activeSession(): string | null {
      const rows = Object.values(ctx.sessions.list.getSnapshot().byId);
      const active = rows.find((session) => (session.retainedBy?.mainView ?? 0) > 0);
      return active?.origin === 'subagent' ? null : (active?.id ?? null);
    }

    function stopApprovalFocus(): void {
      approvalObserver?.disconnect();
      approvalObserver = undefined;
      clearTimeout(approvalTimer);
      unsubscribeApproval?.();
      unsubscribeApproval = undefined;
    }

    function focusApproval(target: Navigation): void {
      stopApprovalFocus();
      function reveal(): boolean {
        const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-approval-key]'));
        if (activeSession() !== target.sessionId) return false;
        const pending = ctx.uiSession.sessionStatus.getSnapshot().get(target.sessionId)?.pendingInteraction;
        if (
          pending?.kind !== 'approval' ||
          (target.callId && pending.callId !== target.callId) ||
          (!target.callId &&
            (pending.callId || pending.toolName !== target.toolName || pending.reason !== target.reason))
        )
          return false;
        const card = cards.find((node) => node.dataset.approvalKey === pending.key);
        if (!card) return false;
        card.scrollIntoView({ block: 'center' });
        card.tabIndex = -1;
        card.focus({ preventScroll: true });
        stopApprovalFocus();
        return true;
      }
      if (!reveal()) {
        approvalObserver = new MutationObserver(reveal);
        approvalObserver.observe(document.body, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['data-approval-key'],
        });
        unsubscribeApproval = ctx.uiSession.sessionStatus.subscribe(reveal);
        // DSH renders one native approval at a time. Wait for the selected request to become visible.
        approvalTimer = setTimeout(stopApprovalFocus, 120_000);
      }
    }

    async function sync(force = false): Promise<void> {
      if (stopped) return;
      if (inFlight) {
        again = again || force || activeSession() !== lastSent;
        return;
      }
      const sessionId = activeSession();
      if (!force && sessionId === lastSent) return;
      inFlight = true;
      try {
        const result = await fetch(ROUTE_SEGMENT + '/desktop-sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-DSH-Session-Card': 'desktop-v1' },
          body: JSON.stringify({ sessionId, ack }),
          signal: AbortSignal.timeout(3500),
          cache: 'no-store',
        });
        if (!result.ok || stopped) return;
        const { target } = (await result.json()) as { target: Navigation | null };
        if (stopped) return;
        lastSent = sessionId;
        if (target && target.expiresAt > Date.now() && target.id !== navigating) {
          stopApprovalFocus();
          try {
            ctx.uiWorkspace.openSession(target.sessionId);
          } catch {
            console.warn('[DSH 会话浮窗] 暂时无法定位会话，稍后重试');
            return;
          }
          navigating = target.id;
          if (target.approvalMatch) focusApproval(target);
          ack = target.id;
          again = true;
        }
      } catch {
        // The Desktop Host may still be starting; the next heartbeat retries.
      } finally {
        inFlight = false;
        if (again) {
          again = false;
          void sync(true);
        }
      }
    }

    function reschedule(): void {
      clearTimeout(timer);
      if (stopped) return;
      timer = setTimeout(() => {
        if (!document.hidden) void sync(true);
        reschedule();
      }, 1200);
    }
    const publish = () => queueMicrotask(() => void sync());
    const wake = () => void sync(true);
    const unsubscribe = ctx.sessions.list.subscribe(publish);
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', wake);
    wake();
    reschedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
      stopApprovalFocus();
      unsubscribe();
      window.removeEventListener('focus', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, 'DSH 会话浮窗导航');
}

window.__ModuleLoader__.load({
  id: 'dsh-session-overlay',
  factory: () => ({ name: 'session-card-desktop', inject: ['sessions', 'uiWorkspace', 'uiSession'], apply }),
});
