import { ROUTE_SEGMENT } from '../shared/constants.ts';
import { desktopReplyTurn } from '../shared/card-reply.ts';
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
      callId?: string;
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
  question?: { callId?: string; key?: string };
  expiresAt: number;
};
type SessionStatusService = {
  getSnapshot(): ReadonlyMap<string, { pendingInteraction?: PendingInteraction }>;
  subscribe(fn: () => void): () => void;
};

type ClientContext = {
  sessions: {
    list: { getSnapshot(): { byId: Record<string, SessionRow> }; subscribe(fn: () => void): () => void };
  };
  uiSession: { sessionStatus?: SessionStatusService };
  uiWorkspace: {
    openSession(sessionId: string): void;
    selection?: {
      getSnapshot(): { sessionId?: string; subagentAddress?: { parentSessionId: string } };
      subscribe(fn: () => void): () => void;
    };
  };
  effect(fn: () => () => void, label: string): void;
  get(name: 'uiSession:sessionStatus' | 'uiSession.sessionStatus', strict?: boolean): SessionStatusService | undefined;
  inject(needs: ['uiSession:sessionStatus'], setup: (scope: ClientContext) => void): void;
  inject(needs: ['slots', 'shortcuts'], setup: (scope: Parameters<typeof registerShortcutSettings>[0]) => void): void;
};

declare const window: Window & {
  dshDesktop?: { protocolVersion?: number };
  __ModuleLoader__: { load(info: { id: string; factory: (require: (id: string) => unknown) => unknown }): void };
};

function apply(ctx: ClientContext, sessionStatus: SessionStatusService): void {
  ctx.effect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    let inFlight = false;
    let again = false;
    let controller: AbortController | undefined;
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
      return { key: pending.key, kind: 'question', sessionId, callId: pending.callId, questions: pending.questions };
    }

    function interactions(): CardInteraction[] {
      const available: CardInteraction[] = [];
      for (const [id, state] of sessionStatus.getSnapshot()) {
        const item = interactionOf(id, state.pendingInteraction);
        if (item) available.push(item);
      }
      return available;
    }

    async function settle(command: InteractionCommand): Promise<boolean> {
      const { target, decision } = command;
      const state = sessionStatus.getSnapshot().get(target.sessionId);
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
    // A failed long poll must not end the sync loop: once lastSent matches the
    // current selection the idle reschedule is a no-op, so remember the failure
    // and let the next 1.2s tick force a fresh heartbeat.
    let retrying = false;
    // Selection that the pending long poll was actually sent with. Scrolling the
    // conversation only changes viewedReplies; aborting the poll for that would
    // fire a fresh POST for every scroll event.
    let inFlightSignature: string | undefined;
    let inFlightSessionId: string | null | undefined;
    let publishQueued = false;
    let scrollTimer: ReturnType<typeof setTimeout> | undefined;

    function visibleReplies(sessionId: string): string[] {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return [];
      const seen = new Set<string>();
      for (const scroller of document.querySelectorAll<HTMLElement>('[data-conversation-scroll]:not([hidden]):not([hidden] *)')) {
        const conversation = scroller.closest<HTMLElement>('[data-conversation-session]');
        if (conversation?.dataset.conversationSession !== sessionId || scroller.closest('[inert]') || !scroller.getClientRects().length) continue;
        const viewport = scroller.getBoundingClientRect();
        const completed = new Set(Array.from(scroller.querySelectorAll<HTMLElement>('[data-chat-flow-kind="turn-tail"][data-chat-turn]'),
          (row) => row.dataset.chatTurn));
        const replies = scroller.querySelectorAll<HTMLElement>(
          '[data-chat-flow-kind="assistant-step"]:not([data-chat-group-part="reasoning"]):not([data-turn-process-hidden]):not([hidden]):not([hidden] *):not([data-chat-motion="collapse"]):not([data-chat-motion="collapse"] *)',
        );
        for (const row of replies) {
          const key = row.dataset.chatNodeKey;
          const turn = desktopReplyTurn(key);
          if (!key || turn === undefined || turn !== row.dataset.chatTurn || !completed.has(turn)) continue;
          const reply = row.getBoundingClientRect();
          if (reply.height > 0 && reply.bottom > viewport.top && reply.bottom <= viewport.bottom + 2) seen.add(key);
        }
      }
      return Array.from(seen).slice(-60);
    }

    function activeSession(): { sessionId: string | null; sessionTitle: string; viewedReplies: string[] } {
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
        viewedReplies: sessionId && !selected?.subagentAddress ? visibleReplies(sessionId) : [],
      };
    }

    function cancelApprovalFocusOnInput(event: Event): void {
      if (event.isTrusted) stopApprovalFocus();
    }

    function stopApprovalFocus(): void {
      window.removeEventListener('keydown', cancelApprovalFocusOnInput, true);
      window.removeEventListener('pointerdown', cancelApprovalFocusOnInput, true);
      approvalObserver?.disconnect();
      approvalObserver = undefined;
      clearTimeout(approvalTimer);
      unsubscribeApproval?.();
      unsubscribeApproval = undefined;
    }

    function focusPending(target: Navigation): void {
      stopApprovalFocus();
      function reveal(): boolean {
        if (activeSession().sessionId !== target.sessionId) return false;
        const pending = sessionStatus.getSnapshot().get(target.sessionId)?.pendingInteraction;
        if (!pending) return false;
        let attribute: string;
        if (target.question) {
          if (pending.kind === 'approval') return false;
          if (target.question.callId ? pending.callId !== target.question.callId :
              target.question.key && pending.key !== target.question.key) return false;
          attribute = pending.kind === 'plan-review' ? 'data-plan-review-key' : 'data-question-key';
        } else {
          if (pending.kind !== 'approval' || (target.callId ? pending.callId !== target.callId :
            pending.callId || pending.toolName !== target.toolName || pending.reason !== target.reason)) return false;
          attribute = 'data-approval-key';
        }
        const card = Array.from(document.querySelectorAll<HTMLElement>('[' + attribute + ']'))
          .find((node) => node.getAttribute(attribute) === pending.key && node.getClientRects().length > 0);
        if (!card) return false;
        card.scrollIntoView({ block: 'center' });
        card.tabIndex = -1;
        card.focus({ preventScroll: true });
        stopApprovalFocus();
        return true;
      }
      if (!reveal()) {
        window.addEventListener('keydown', cancelApprovalFocusOnInput, true);
        window.addEventListener('pointerdown', cancelApprovalFocusOnInput, true);
        approvalObserver = new MutationObserver(reveal);
        approvalObserver.observe(document.body, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['data-approval-key', 'data-question-key', 'data-plan-review-key'],
        });
        unsubscribeApproval = sessionStatus.subscribe(reveal);
        // DSH renders one native approval at a time. Wait for the selected request to become visible.
        approvalTimer = setTimeout(stopApprovalFocus, 120_000);
      }
    }

    async function sync(force = false): Promise<void> {
      if (stopped) return;
      const selection = activeSession();
      const signature = JSON.stringify(selection);
      if (inFlight) {
        if (force) {
          again = true;
          controller?.abort();
        } else if (signature !== inFlightSignature) {
          // The pending poll carries an older selection. Switching sessions
          // restarts it at once; more replies scrolling into view are picked up
          // by the chained sync as soon as the current response returns.
          again = true;
          if (selection.sessionId !== inFlightSessionId) controller?.abort();
        }
        return;
      }
      if (!force && signature === lastSent && !retrying) return;
      let completed = false;
      inFlight = true;
      inFlightSignature = signature;
      inFlightSessionId = selection.sessionId;
      const current = new AbortController();
      controller = current;
      const abortTimer = setTimeout(() => current.abort(), 25_000);
      try {
        const result = await fetch(ROUTE_SEGMENT + '/desktop-sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-DSH-Session-Card': 'desktop-v1' },
          body: JSON.stringify({
            sessionId: selection.sessionId,
            sessionTitle: selection.sessionTitle,
            viewedReplies: selection.viewedReplies,
            ack,
            receipt,
            interactions: interactions(),
            wait: 12_000,
          }),
          signal: current.signal,
          cache: 'no-store',
        });
        if (stopped) return;
        if (!result.ok) {
          retrying = true;
          return;
        }
        const { target, command } = (await result.json()) as {
          target: Navigation | null;
          command?: InteractionCommand | null;
        };
        if (stopped) return;
        lastSent = signature;
        retrying = false;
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
            retrying = true;
            return;
          }
          navigating = target.id;
          if (target.approvalMatch || target.question) focusPending(target);
          ack = target.id;
          again = true;
        }
        completed = true;
      } catch {
        // The Desktop Host may still be starting; the next heartbeat retries.
        if (!stopped) retrying = true;
      } finally {
        clearTimeout(abortTimer);
        if (controller === current) controller = undefined;
        inFlight = false;
        if (again || (completed && !stopped)) {
          again = false;
          void sync(true);
        }
      }
    }

    function reschedule(): void {
      clearTimeout(timer);
      if (stopped) return;
      timer = setTimeout(() => {
        // While a long poll is pending nothing can be sent; the response chain
        // calls sync again. Only idle or failed states need the timer.
        if (!inFlight) void sync();
        reschedule();
      }, 1200);
    }
    const publish = () => {
      if (publishQueued) return;
      publishQueued = true;
      queueMicrotask(() => {
        publishQueued = false;
        if (!stopped) void sync();
      });
    };
    // Scroll events arrive dozens of times per second; measure visible replies
    // at most every 200ms instead of once per event.
    const onScroll = () => {
      if (scrollTimer) return;
      scrollTimer = setTimeout(() => {
        scrollTimer = undefined;
        publish();
      }, 200);
    };
    const wake = () => void sync(true);
    const unsubscribe = ctx.sessions.list.subscribe(publish);
    const unsubscribeSelection = ctx.uiWorkspace.selection?.subscribe(publish);
    const unsubscribeInteractions = sessionStatus.subscribe(wake);
    window.addEventListener('focus', wake);
    window.addEventListener('blur', wake);
    document.addEventListener('visibilitychange', wake);
    document.addEventListener('scroll', onScroll, true);
    wake();
    reschedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(scrollTimer);
      scrollTimer = undefined;
      controller?.abort();
      stopApprovalFocus();
      unsubscribe();
      unsubscribeSelection?.();
      unsubscribeInteractions();
      window.removeEventListener('focus', wake);
      window.removeEventListener('blur', wake);
      document.removeEventListener('visibilitychange', wake);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, 'DSH 会话浮窗导航');
}

window.__ModuleLoader__.load({
  id: 'dsh-session-overlay',
  factory: (require) => ({
    name: 'session-card-desktop',
    apply(ctx: ClientContext) {
      // The desktop bridge exposes `dshDesktop`; `protocolVersion` is not present on
      // every 0.4 build, so only the bridge's existence is a reliable guard.
      if (location.protocol !== 'dsh-app:' || location.hostname !== 'app' || !window.dshDesktop)
        return;
      // Resolve UI services lazily in a child scope instead of declaring them on the
      // module entry. In DSH 0.4 a fresh boot can leave a module-level injected entry
      // in "loading" forever, while HMR's forced refresh activates it normally.
      ctx.inject(['sessions', 'uiWorkspace', 'uiSession'], (ready) => {
        // DSH 0.3 keeps the interaction table directly on uiSession. DSH 0.4 moved it
        // into a separate Cordis service and its namespace proxy THROWS on reading the
        // old `sessionStatus` field even when uiSession itself is injected. Probe the
        // legacy field defensively, then wait for the new service in a nested scope.
        let legacyStatus: SessionStatusService | undefined;
        try { legacyStatus = ready.uiSession.sessionStatus; } catch { legacyStatus = undefined; }
        if (legacyStatus) apply(ready, legacyStatus);
        else ready.inject(['uiSession:sessionStatus'], (scope) => {
          const sessionStatus = scope.get('uiSession:sessionStatus') as SessionStatusService | undefined
            ?? scope.uiSession.sessionStatus;
          if (sessionStatus) apply(scope, sessionStatus);
        });
      });
      ctx.inject(['slots', 'shortcuts'], (scope) =>
        registerShortcutSettings(scope, require('react') as typeof import('react')),
      );
    },
  }),
});
