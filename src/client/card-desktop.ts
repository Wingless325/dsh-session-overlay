import { ROUTE_SEGMENT } from '../shared/constants.ts';
import { registerShortcutSettings } from './shortcut-settings.ts';
import type {
  CardInteraction,
  InteractionCommand,
  InteractionReceipt,
  QuestionAnswer,
  QuestionItem,
} from '../shared/card-interaction.ts';

type SessionRow = {
  id: string;
  retainedBy?: { mainView?: number };
  origin?: string;
  title?: string;
  displayTitle?: string;
  blank?: boolean;
};
type PendingInteraction = { key: string } & (
  | {
      kind: 'approval';
      toolName: string;
      callId?: string;
      reason?: string;
      answerable?: boolean;
      answer(value: 'allowed-once' | 'rejected'): Promise<void>;
    }
  | {
      kind: 'question' | 'plan-review';
      questions: readonly QuestionItem[];
      getSnapshot(): { channel: 'waterfall' | 'rpc' | 'none'; closed: boolean };
      answer(value: QuestionAnswer): Promise<void>;
    }
);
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
      getSnapshot(): ReadonlyMap<string, { pendingInteraction?: PendingInteraction }>;
      subscribe(fn: () => void): () => void;
    };
  };
  uiWorkspace: {
    openSession(sessionId: string): void;
    selection?: {
      getSnapshot(): { sessionId?: string; subagentAddress?: { parentSessionId: string } };
      subscribe(fn: () => void): () => void;
    };
  };
  effect(fn: () => () => void, label: string): void;
  inject(needs: string[], setup: (scope: Parameters<typeof registerShortcutSettings>[0]) => void): void;
};

declare const window: Window & {
  dshDesktop?: { protocolVersion?: number };
  __ModuleLoader__: { load(info: { id: string; factory: (require: (id: string) => unknown) => unknown }): void };
};

function apply(ctx: ClientContext): void {
  if (location.protocol !== 'dsh-app:' || location.hostname !== 'app' || !window.dshDesktop?.protocolVersion) return;
  ctx.effect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    let inFlight = false;
    let again = false;
    let ack: string | undefined;
    let receipt: InteractionReceipt | undefined;

    function interactionOf(sessionId: string, pending: PendingInteraction | undefined): CardInteraction | undefined {
      if (!pending) return undefined;
      if (pending.kind === 'approval') {
        if (pending.answerable !== true) return undefined;
        const { key, kind, toolName, callId, reason } = pending;
        return { key, kind, sessionId, toolName, callId, reason };
      }
      if (pending.kind !== 'question' && pending.kind !== 'plan-review') return undefined;
      const state = pending.getSnapshot?.();
      if (!state || state.closed || state.channel === 'none') return undefined;
      return { key: pending.key, kind: 'question', sessionId: sessionId, questions: pending.questions };
    }

    function interactions(): CardInteraction[] {
      const available: CardInteraction[] = [];
      for (const [id, state] of ctx.uiSession.sessionStatus.getSnapshot()) {
        const item = interactionOf(id, state.pendingInteraction);
        if (item) available.push(item);
      }
      return available;
    }

    async function settle(command: InteractionCommand): Promise<boolean> {
      const { target, decision } = command;
      const state = ctx.uiSession.sessionStatus.getSnapshot().get(target.sessionId);
      const pending = state?.pendingInteraction;
      const current = interactionOf(target.sessionId, pending);
      if (!pending || !current || current.key !== target.key || current.kind !== decision.kind) return false;
      try {
        if (pending.kind === 'approval' && decision.kind === 'approval') {
          await pending.answer(decision.value);
        } else if (pending.kind !== 'approval' && decision.kind === 'question') {
          await pending.answer(decision.value);
        } else return false;
        return true;
      } catch {
        return false;
      }
    }
    let navigating: string | undefined;
    let approvalObserver: MutationObserver | undefined;
    let approvalTimer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribeApproval: (() => void) | undefined;
    let lastSent: string | undefined;

    function viewingLatestReply(): boolean {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return false;
      const selector = '[data-conversation-scroll] [data-chat-following-tail] [data-chat-flow]';
      for (const flow of document.querySelectorAll<HTMLElement>(selector)) {
        const scroller = flow.closest<HTMLElement>('[data-conversation-scroll]');
        if (!scroller?.getClientRects().length) continue;
        const replies = flow.querySelectorAll<HTMLElement>(
          '[data-chat-flow-kind="assistant-step"]:not([data-chat-group-part="reasoning"]):not([data-turn-process-hidden]):not([hidden]):not([hidden] *)',
        );
        const latest = Array.from(replies).reverse().find((item) => item.getClientRects().length > 0);
        if (!latest) continue;
        const viewport = scroller.getBoundingClientRect();
        const reply = latest.getBoundingClientRect();
        if (reply.height > 0 && reply.bottom > viewport.top && reply.bottom <= viewport.bottom + 2) return true;
      }
      return false;
    }

    function activeSession(): { sessionId: string | null; sessionTitle: string; viewing: boolean } {
      const rows = ctx.sessions.list.getSnapshot().byId;
      const selected = ctx.uiWorkspace.selection?.getSnapshot();
      const retained = Object.values(rows).find((row) => (row.retainedBy?.mainView ?? 0) > 0);
      const sessionId = selected
        ? (selected.subagentAddress?.parentSessionId ?? selected.sessionId ?? null)
        : retained?.origin === 'subagent'
          ? null
          : (retained?.id ?? null);
      const row = sessionId ? rows[sessionId] : undefined;
      return {
        sessionId,
        sessionTitle: row?.title || (row?.blank ? '新会话' : (row?.displayTitle ?? '')),
        viewing: Boolean(sessionId && !selected?.subagentAddress && viewingLatestReply()),
      };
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
        if (activeSession().sessionId !== target.sessionId) return false;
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
        again = again || force || JSON.stringify(activeSession()) !== lastSent;
        return;
      }
      const selection = activeSession();
      const signature = JSON.stringify(selection);
      if (!force && signature === lastSent) return;
      inFlight = true;
      try {
        const result = await fetch(ROUTE_SEGMENT + '/desktop-sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-DSH-Session-Card': 'desktop-v1' },
          body: JSON.stringify({
            sessionId: selection.sessionId,
            sessionTitle: selection.sessionTitle,
            // Give the native timeline time to commit a just-completed turn before acknowledging it.
            viewedAt: selection.viewing ? Date.now() - 1500 : undefined,
            ack,
            receipt,
            interactions: interactions(),
          }),
          signal: AbortSignal.timeout(3500),
          cache: 'no-store',
        });
        if (!result.ok || stopped) return;
        const { target, command } = (await result.json()) as {
          target: Navigation | null;
          command?: InteractionCommand | null;
        };
        if (stopped) return;
        lastSent = signature;
        if (command && command.expiresAt > Date.now() && command.id !== receipt?.id) {
          receipt = { id: command.id, ok: await settle(command) };
          again = true;
        }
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
        void sync(true);
        reschedule();
      }, 1200);
    }
    const publish = () => queueMicrotask(() => void sync());
    const wake = () => void sync(true);
    const unsubscribe = ctx.sessions.list.subscribe(publish);
    const unsubscribeSelection = ctx.uiWorkspace.selection?.subscribe(publish);
    const unsubscribeInteractions = ctx.uiSession.sessionStatus.subscribe(wake);
    window.addEventListener('focus', wake);
    window.addEventListener('blur', wake);
    document.addEventListener('visibilitychange', wake);
    document.addEventListener('scroll', publish, true);
    wake();
    reschedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
      stopApprovalFocus();
      unsubscribe();
      unsubscribeSelection?.();
      unsubscribeInteractions();
      window.removeEventListener('focus', wake);
      window.removeEventListener('blur', wake);
      document.removeEventListener('visibilitychange', wake);
      document.removeEventListener('scroll', publish, true);
    };
  }, 'DSH 会话浮窗导航');
}

window.__ModuleLoader__.load({
  id: 'dsh-session-overlay',
  factory: (require) => ({
    name: 'session-card-desktop',
    inject: ['sessions', 'uiWorkspace', 'uiSession'],
    apply(ctx: ClientContext) {
      apply(ctx);
      if (location.protocol !== 'dsh-app:' || location.hostname !== 'app' || !window.dshDesktop?.protocolVersion)
        return;
      ctx.inject(['slots', 'shortcuts'], (scope) =>
        registerShortcutSettings(scope, require('react') as typeof import('react')),
      );
    },
  }),
});
