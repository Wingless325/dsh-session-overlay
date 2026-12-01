import { randomUUID } from 'node:crypto';
import type { CardFeed, CardSessionInfo } from '../card-feed.ts';
import type { CardDesktop } from '../card-desktop.ts';
import type { RouteInput } from './types.ts';
import type { RouteResult } from '../http.ts';
import { handleCardModelRoutes, type CardModels } from './card-model.ts';
import { failResult, invalidJson, methodNotAllowed, okResult } from './result.ts';

export type SessionController = {
  list(
    request: object,
    signal: AbortSignal,
  ): Promise<{
    items: readonly {
      sessionId: string;
      updatedAt: number;
      running: boolean;
      blank: boolean;
      origin?: string;
      projections?: { values?: { title?: string | null } };
    }[];
  }>;
  page(
    request: { address: { kind: 'session'; sessionId: string }; maxMessages: number },
    signal: AbortSignal,
  ): Promise<{ records: readonly { event: unknown }[] }>;
  prompt(
    request: {
      requestId: string;
      sessionId: string;
      mode: 'queue';
      content: readonly { type: 'text'; text: string }[];
    },
    signal: AbortSignal,
  ): Promise<{ accepted: true }>;
};

type ArchiveRegistry = { readonly archivedSessionIds: readonly string[] };

export async function handleCardRoutes(
  {
    cardFeed,
    controller,
    desktop,
    workspace,
    models,
  }: {
    cardFeed: CardFeed;
    controller?: SessionController;
    desktop?: CardDesktop;
    workspace?: ArchiveRegistry;
    models?: CardModels;
  },
  input: RouteInput,
): Promise<RouteResult | undefined> {
  const signal = input.signal ?? AbortSignal.timeout(20_000);
  const isArchived = (id: string) => workspace?.archivedSessionIds.includes(id) ?? false;
  if (input.rest === 'card-model' || input.rest === 'card-models') {
    return handleCardModelRoutes(models, input, isArchived, signal);
  }
  const archived = () => failResult('bad-request', '该会话已归档，请在主窗口取消归档后继续');
  if (input.rest === 'card-debug' && input.method === 'GET') {
    return okResult({ ...cardFeed.stats(), revision: cardFeed.snapshot().revision });
  }
  if (input.rest === 'card-progress' && input.method === 'GET') {
    const since = Number(input.url.searchParams.get('since') ?? -1);
    await cardFeed.waitForRevision(since, 8000, undefined, signal);
    const preferred = desktop?.selection().currentSessionId ?? null;
    const archivedIds = new Set(workspace?.archivedSessionIds);
    const active = cardFeed.progress().filter((task) => !archivedIds.has(task.sessionId));
    const busy = active.filter((task) => ['thinking', 'working', 'replying', 'waiting'].includes(task.phase));
    busy.sort(
      (a, b) =>
        Number(b.phase === 'waiting') - Number(a.phase === 'waiting') ||
        Number(b.sessionId === preferred) - Number(a.sessionId === preferred) ||
        b.updatedAt - a.updatedAt,
    );
    const cutoff = Date.now() - 18_000;
    const outcomes = cardFeed
      .outcomes()
      .filter((task) => !archivedIds.has(task.sessionId))
      .sort((a, b) => b.finishedAt - a.finishedAt);
    const recent = outcomes.filter((task) => task.finishedAt > cutoff);
    const failures = outcomes.filter((task) => task.phase === 'error');
    // A terminal result is allowed to expire even without another Host event.
    return okResult({
      revision: cardFeed.revision(),
      task: busy[0] ?? recent[0] ?? null,
      otherActive: Math.max(0, busy.length - 1),
      preferredSessionId: preferred,
      tasks: busy,
      recent,
      failures,
    });
  }
  if (input.rest === 'card-sessions' && input.method === 'GET') {
    const items = controller ? (await controller.list({}, signal)).items : [];
    const selection = desktop?.selection() ?? { currentSessionId: null, connected: false };
    const archivedIds = new Set(workspace?.archivedSessionIds);
    if (selection.currentSessionId && archivedIds.has(selection.currentSessionId)) selection.currentSessionId = null;
    if (!controller)
      return okResult({ ...selection, sessions: cardFeed.list().filter((item) => !archivedIds.has(item.id)) });
    const focus = input.url.searchParams.get('focus');
    const live = new Map(cardFeed.list().map((session) => [session.id, session]));
    const sessions: CardSessionInfo[] = items
      .filter(
        (item) =>
          !archivedIds.has(item.sessionId) &&
          item.origin !== 'subagent' &&
          (!item.blank || item.sessionId === selection.currentSessionId || item.sessionId === focus),
      )
      .sort(
        (a, b) =>
          Number(b.sessionId === focus) - Number(a.sessionId === focus) ||
          Number(b.sessionId === selection.currentSessionId) - Number(a.sessionId === selection.currentSessionId) ||
          Number(b.running) - Number(a.running) ||
          b.updatedAt - a.updatedAt,
      )
      .slice(0, 30)
      .map((item) => {
        const cached = live.get(item.sessionId);
        const title = item.projections?.values?.title;
        return {
          id: item.sessionId,
          phase: item.running
            ? cached?.phase && cached.phase !== 'idle' && cached.phase !== 'done'
              ? cached.phase
              : 'working'
            : (cached?.phase ?? 'idle'),
          updatedAt: item.updatedAt,
          lastUser: title || cached?.lastUser || (item.blank ? '新会话' : ''),
        };
      });
    return okResult({ ...selection, sessions });
  }
  if (desktop && input.method === 'POST' && input.rest === 'card-open') {
    const body = JSON.parse(input.body ?? 'null');
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.slice(0, 160) : '';
    if (!sessionId) return failResult('bad-request', '请选择会话');
    if (isArchived(sessionId)) return archived();
    const approvals = cardFeed.snapshot(sessionId).approvals;
    const approval = approvals.find((item) => item.id === body.approvalId);
    if (body.approvalId && !approval) return failResult('bad-request', '这条授权请求已结束');
    if (!approval) return okResult({ ok: true, ...desktop.navigate({ sessionId }) });
    const matches = approvals.filter((item) =>
      approval.callId
        ? item.callId === approval.callId
        : !item.callId && item.toolName === approval.toolName && item.reason === approval.reason,
    );
    return okResult({
      ok: true,
      ...desktop.navigate({
        sessionId,
        callId: approval.callId,
        toolName: approval.toolName,
        reason: approval.reason,
        approvalMatch: matches.length === 1 && Boolean(approval.callId || approval.toolName),
      }),
    });
  }
  if (desktop && input.method === 'POST' && input.rest === 'card-open-cancel') {
    const { id } = JSON.parse(input.body ?? '{}');
    if (typeof id === 'string') desktop.cancel(id);
    return okResult({ ok: true });
  }
  if (input.rest === 'card-history' && input.method === 'GET') {
    const sessionId = input.url.searchParams.get('session') ?? '';
    if (!controller || !sessionId) return failResult('bad-request', '无法读取该会话');
    if (isArchived(sessionId)) return archived();
    await cardFeed.loadHistory(sessionId, async () => {
      const { records } = await controller.page({ address: { kind: 'session', sessionId }, maxMessages: 30 }, signal);
      return records.map((record) => record.event);
    });
    return isArchived(sessionId) ? archived() : okResult(cardFeed.snapshot(sessionId));
  }
  if (input.rest === 'card-send') {
    if (input.method !== 'POST') return methodNotAllowed();
    if (!controller) return failResult('unsupported', '会话服务暂不可用');
    let body: { text?: unknown; sessionId?: unknown; requestId?: unknown } | null;
    try {
      body = JSON.parse(input.body ?? 'null');
    } catch {
      return invalidJson();
    }
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
    if (!text || text.length > 32_000 || !sessionId) return failResult('bad-request', '请选择会话并填写消息');
    if (isArchived(sessionId)) return archived();
    const suppliedId = body?.requestId;
    const requestId = typeof suppliedId === 'string' && /^[a-f0-9-]{36}$/i.test(suppliedId) ? suppliedId : randomUUID();
    try {
      const result = await controller.prompt(
        { requestId, sessionId, mode: 'queue', content: [{ type: 'text', text }] },
        signal,
      );
      if (result.accepted !== true) return failResult('generate-error', 'DSH 未确认接收');
      cardFeed.noteSubmission(requestId);
      return okResult({ ok: true });
    } catch {
      return failResult('generate-error', 'DSH 未确认接收，请重试或在主窗口查看');
    }
  }
  if (input.rest !== 'card-state' || input.method !== 'GET') return undefined;
  const sessionId = input.url.searchParams.get('session') ?? undefined;
  if (sessionId && isArchived(sessionId)) return archived();
  const since = Number(input.url.searchParams.get('since') ?? -1);
  const timeout = Number(input.url.searchParams.get('timeout') ?? 10_000);
  const waitMs = Number.isFinite(timeout) ? Math.max(0, Math.min(15_000, timeout)) : 10_000;
  const snapshot = await cardFeed.waitForChange(since, waitMs, sessionId, signal);
  return sessionId && isArchived(sessionId) ? archived() : okResult(snapshot ?? cardFeed.snapshot(sessionId));
}
