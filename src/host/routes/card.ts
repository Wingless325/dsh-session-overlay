import { randomUUID } from 'node:crypto';
import type { CardEvent, CardFeed, CardSessionInfo } from '../card-feed.ts';
import type { CardDecision, CardInteraction, QuestionAnswer } from '../../shared/card-interaction.ts';
import { loadCardImage, markdownSources, stageCardFile, type CardMediaServices, type ImageRef } from '../card-media.ts';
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
      cwd?: string;
      origin?: string;
      projections?: { values?: { title?: string | null } };
    }[];
  }>;
  /** DSH 0.4 renamed `page()` to `events()`; both return the same page envelope. */
  events?(request: SessionPageRequest, signal: AbortSignal): Promise<SessionPageResult>;
  /** DSH <= 0.3 read API. */
  page?(request: SessionPageRequest, signal: AbortSignal): Promise<SessionPageResult>;
  create?(request: { cwd?: string; workspaceId?: string }): Promise<{ sessionId: string }>;
  attachment?(request: { sessionId: string; attachment: ImageRef }): Promise<{ data: string }>;
  cancel?(request: { sessionId: string }): { accepted: true };
  state?(request: { sessionId: string }, signal: AbortSignal): Promise<{ queue: readonly QueuedItem[] | null }>;
  updateQueue?(request: { sessionId: string; itemId: string; action: { kind: 'remove' } }): Promise<{ accepted: true }>;
  prompt(
    request: {
      requestId: string;
      sessionId: string;
      mode: 'queue';
      content: readonly ({ type: 'text'; text: string } | { type: 'file'; receiptId: string })[];
    },
    signal: AbortSignal,
  ): Promise<{ accepted: true }>;
};

type QueuedItem = { id: string; placement: string; rpcId?: string; content: readonly unknown[] };

export type SessionPageRequest = {
  address:
    | { kind: 'session'; sessionId: string }
    | { kind: 'subagent'; parentSessionId: string; childSessionId: string; mode: 'unknown' };
  maxMessages: number;
  beforeSeq?: number;
  throughSeq?: number;
};

export type SessionPageResult = {
  records: readonly { event: unknown }[];
  hasMore?: boolean;
};

/** DSH 0.4 moved the history API to `sessionController.events()`; keep 0.3 working too. */
export async function readSessionPage(
  controller: SessionController,
  request: SessionPageRequest,
  signal: AbortSignal,
): Promise<SessionPageResult> {
  if (typeof controller.events === 'function') return controller.events(request, signal);
  if (typeof controller.page === 'function') return controller.page(request, signal);
  throw new Error('会话控制器不支持读取历史（需要 DSH 0.4+ 或 0.3）');
}

function userQueue(queue: readonly QueuedItem[] | null): QueuedItem[] {
  return (queue ?? []).filter((item) => item.placement === 'queued' && typeof item.id === 'string' && Boolean(item.rpcId));
}

function queuePreview(item: QueuedItem) {
  const text: string[] = [];
  const attachments: string[] = [];
  for (const value of item.content) {
    const part = value as { type?: string; text?: unknown; name?: unknown; attachment?: { name?: unknown } } | null;
    if (part?.type === 'text' && typeof part.text === 'string') text.push(part.text);
    else if (part?.type === 'image' || part?.type === 'file') {
      const name = part.attachment?.name ?? part.name;
      attachments.push(typeof name === 'string' && name.trim() ? name.slice(0, 200) : part.type === 'image' ? '图片' : '文件');
    }
  }
  const message = text.join('\n\n');
  return { id: item.id, text: message.slice(0, 32_000), attachments,
    ...(message.length > 32_000 ? { truncated: true } : {}) };
}

async function sessionHistoryPage(controller: SessionController, sessionId: string, signal: AbortSignal, beforeSeq?: number) {
  const { records, hasMore } = await readSessionPage(controller, {
    address: { kind: 'session', sessionId },
    maxMessages: 30,
    ...(beforeSeq === undefined ? {} : { beforeSeq }),
  }, signal);
  const events = records.map((record) => record.event as CardEvent);
  const first = events[0]?.seq;
  const olderBefore = hasMore && typeof first === 'number' && Number.isSafeInteger(first) && first > 0 &&
    (beforeSeq === undefined || first < beforeSeq) ? first : null;
  return { events, olderBefore };
}

function historyCursor(value: string | null): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const seq = Number(value);
  return Number.isSafeInteger(seq) && seq > 0 ? seq : undefined;
}

type ArchiveRegistry = {
  readonly archivedSessionIds: readonly string[];
  archiveSession?(sessionId: string): Promise<void>;
  list?(): readonly { id: string; path: string; sessionIds: readonly string[] }[];
};

export async function handleCardRoutes(
  {
    cardFeed,
    controller,
    desktop,
    workspace,
    models,
    media,
  }: {
    cardFeed: CardFeed;
    controller?: SessionController;
    desktop?: CardDesktop;
    workspace?: ArchiveRegistry;
    models?: CardModels;
    media?: CardMediaServices;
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
  if (input.rest === 'card-activity' && input.method === 'GET') {
    const since = Number(input.url.searchParams.get('since') ?? -1);
    await cardFeed.waitForRevision(since, 8000, undefined, signal);
    const tasks = cardFeed.progress().filter((task) => !isArchived(task.sessionId));
    return okResult({
      revision: cardFeed.revision(),
      running: tasks.some((task) => task.phase === 'thinking' || task.phase === 'working' || task.phase === 'replying'),
      pending: tasks.some((task) => task.phase === 'waiting'),
    });
  }
  if (input.rest === 'card-progress' && input.method === 'GET') {
    const since = Number(input.url.searchParams.get('since') ?? -1);
    await cardFeed.waitForRevision(since, 8000, undefined, signal);
    const archivedIds = new Set(workspace?.archivedSessionIds);
    const selection = desktop?.selection();
    const preferred =
      selection?.currentSessionId && !isArchived(selection.currentSessionId) ? selection.currentSessionId : null;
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
    const unread = cardFeed
      .unreadOutcomes()
      .filter((task) => !archivedIds.has(task.sessionId))
      .sort((a, b) => b.finishedAt - a.finishedAt);
    const failures = unread.filter((task) => task.phase === 'error');
    const current = preferred ? active.find((task) => task.sessionId === preferred) : undefined;
    const currentRun = busy.find((task) => task.sessionId === preferred);
    const result = recent.find((task) => task.sessionId === preferred);
    const currentSession = preferred
      ? {
          ...(currentRun ?? result ?? current),
          sessionId: preferred,
          phase: currentRun?.phase ?? result?.phase ?? 'idle',
          startedAt: currentRun?.startedAt ?? result?.startedAt ?? 0,
          finishedAt: result && !currentRun ? result.finishedAt : 0,
          activeAgents: current?.activeAgents ?? 0,
          lastUser: selection?.sessionTitle || current?.lastUser || result?.lastUser,
        }
      : null;
    // A terminal result is allowed to expire even without another Host event.
    return okResult({
      revision: cardFeed.revision(),
      task: currentSession,
      currentSession,
      desktopConnected: selection?.connected ?? false,
      otherActive: busy.filter((task) => task.sessionId !== preferred && task.phase !== 'waiting').length,
      preferredSessionId: preferred,
      tasks: busy,
      recent,
      failures,
      unread,
    });
  }
  if (input.rest === 'card-sessions' && input.method === 'GET') {
    const since = input.url.searchParams.get('selection');
    if (since !== null && desktop) await desktop.waitForSelectionChange(Number(since), signal);
    const items = controller ? (await controller.list({}, signal)).items : [];
    const selection = desktop?.selection() ?? { currentSessionId: null, connected: false, selectionRevision: 0 };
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
          (!item.blank ||
            !!item.projections?.values?.title ||
            cardFeed.createdSession(item.sessionId) ||
            item.sessionId === selection.currentSessionId ||
            item.sessionId === focus),
      )
      .sort(
        (a, b) =>
          Number(b.sessionId === focus) - Number(a.sessionId === focus) ||
          Number(b.sessionId === selection.currentSessionId) - Number(a.sessionId === selection.currentSessionId) ||
          Number(b.running) - Number(a.running) ||
          b.updatedAt - a.updatedAt,
      )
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
    let body: any;
    try {
      body = JSON.parse(input.body ?? 'null');
    } catch {
      return invalidJson();
    }
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.slice(0, 160) : '';
    if (!sessionId) return failResult('bad-request', '请选择会话');
    if (isArchived(sessionId)) return archived();
    if (body?.question === true) {
      const pending = desktop.interaction(sessionId);
      const task = cardFeed.progress().find((entry) => entry.sessionId === sessionId);
      const live = pending?.kind === 'question' ? pending : undefined;
      if (!live && !task?.waitingQuestions) return failResult('bad-request', '这条问题已结束');
      return okResult({ ok: true, ...desktop.navigate({
        sessionId,
        question: { callId: live?.callId ?? task?.waitingQuestionCallId, key: live?.key },
      }) });
    }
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
    let id: unknown;
    try {
      ({ id } = JSON.parse(input.body ?? '{}'));
    } catch {
      return invalidJson();
    }
    if (typeof id === 'string') desktop.cancel(id);
    return okResult({ ok: true });
  }
  if (input.rest === 'card-history' && input.method === 'GET') {
    const sessionId = input.url.searchParams.get('session') ?? '';
    if (!controller || !sessionId) return failResult('bad-request', '无法读取该会话');
    if (isArchived(sessionId)) return archived();
    const cursor = input.url.searchParams.get('before');
    const beforeSeq = historyCursor(cursor);
    if (cursor !== null && beforeSeq === undefined) return failResult('bad-request', '历史位置无效');
    const { events, olderBefore } = await sessionHistoryPage(controller, sessionId, signal, beforeSeq);
    if (isArchived(sessionId)) return archived();
    if (beforeSeq !== undefined) {
      return okResult({ sessionId, olderBefore, frames: cardFeed.visibleFrames(cardFeed.historyFrames(events)) });
    }
    cardFeed.loadHistory(sessionId, events);
    return okResult({ ...cardFeed.snapshot(sessionId), olderBefore });
  }
  if (input.rest === 'card-outcome') {
    if (input.method !== 'GET') return methodNotAllowed();
    const sessionId = input.url.searchParams.get('session') ?? '';
    const id = input.url.searchParams.get('outcome') ?? '';
    if (!controller || !sessionId || !id || isArchived(sessionId)) return failResult('bad-request', '找不到这条结果');
    try {
      const result = await cardFeed.loadResult(sessionId, id, async ({ beforeSeq, throughSeq }) => {
        const page = await readSessionPage(controller, {
          address: { kind: 'session', sessionId }, maxMessages: 50,
          ...(beforeSeq === undefined ? {} : { beforeSeq }),
          ...(throughSeq === undefined ? {} : { throughSeq }),
        }, signal);
        return { events: page.records.map((record) => record.event as CardEvent), hasMore: page.hasMore };
      });
      if (isArchived(sessionId)) return archived();
      return result ? okResult({ ok: true, ...result }) : failResult('bad-request', '暂时找不到这一轮的结果，提醒已保留。');
    } catch {
      return failResult('generate-error', '读取回合结果失败，请重试。');
    }
  }
  if (input.rest === 'card-subagent') {
    if (input.method !== 'GET') return methodNotAllowed();
    const parent = input.url.searchParams.get('session') ?? '';
    const child = input.url.searchParams.get('child') ?? '';
    if (!controller || !parent || !child || !cardFeed.hasSubagent(parent, child)) {
      return failResult('bad-request', '无法读取该子代理');
    }
    if (isArchived(parent)) return archived();
    try {
      await cardFeed.loadSubagentHistory(parent, child, async () => {
        const result = await readSessionPage(
          controller,
          {
            address: { kind: 'subagent', parentSessionId: parent, childSessionId: child, mode: 'unknown' },
            maxMessages: 30,
          },
          signal,
        );
        return result.records.map((record) => record.event);
      });
      return isArchived(parent) ? archived() : okResult({ ok: true });
    } catch {
      return failResult('generate-error', '暂时无法读取子代理历史');
    }
  }
  if (input.rest === 'card-select-session') {
    if (input.method !== 'POST') return methodNotAllowed();
    if (!desktop || !controller) return failResult('unsupported', '主界面会话同步暂不可用');
    let id: unknown;
    try {
      id = JSON.parse(input.body ?? 'null')?.sessionId;
    } catch {
      return invalidJson();
    }
    if (typeof id !== 'string' || !id || id.length > 160 || isArchived(id))
      return failResult('bad-request', '该会话已不可用');
    if (!desktop.selection().connected) return failResult('generate-error', '主界面正在重连，暂时无法切换会话');
    const { items } = await controller.list({}, signal);
    if (!items.some((item) => item.sessionId === id && item.origin !== 'subagent')) {
      return failResult('bad-request', '找不到这个会话');
    }
    return (await desktop.select(id, signal))
      ? okResult({ ok: true, sessionId: id })
      : failResult('generate-error', desktop.selection().connected ? '主界面未确认切换，请重试' : '主界面正在重连，暂时无法切换会话');
  }
  if (input.rest === 'card-read-outcome') {
    if (input.method !== 'POST') return methodNotAllowed();
    try {
      const { sessionId, outcomeId, outcomeIds } = JSON.parse(input.body ?? '{}');
      if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 160 || isArchived(sessionId)) {
        return failResult('bad-request', '找不到这条结果提醒');
      }
      if (
        Array.isArray(outcomeIds) &&
        outcomeIds.length <= 60 &&
        outcomeIds.every((id) => typeof id === 'string' && id.length <= 255)
      ) {
        cardFeed.readCompletions(sessionId, outcomeIds);
      } else if (typeof outcomeId !== 'string' || !cardFeed.readOutcome(sessionId, outcomeId)) {
        return failResult('bad-request', '找不到这条结果提醒');
      }
      return okResult({ ok: true });
    } catch {
      return invalidJson();
    }
  }
  if (input.rest === 'card-new-session') {
    if (input.method !== 'POST') return methodNotAllowed();
    if (!controller?.create) return failResult('unsupported', '新建会话暂不可用');
    try {
      const body = JSON.parse(input.body ?? '{}');
      const current = typeof body?.sessionId === 'string' ? body.sessionId : desktop?.selection().currentSessionId;
      const { items } = await controller.list({}, signal);
      const cwd = current && !isArchived(current) ? items.find((item) => item.sessionId === current)?.cwd : undefined;
      const workspaces = workspace?.list?.() ?? [];
      const selected =
        workspaces.find((item) => current && item.sessionIds.includes(current)) ??
        workspaces.find((item) => cwd && item.path.toLowerCase() === cwd.toLowerCase());
      const session = await controller.create(selected ? { workspaceId: selected.id } : cwd ? { cwd } : {});
      cardFeed.noteCreatedSession(session.sessionId);
      const synced = (await desktop?.select(session.sessionId, signal)) ?? false;
      return okResult({ ok: true, sessionId: session.sessionId, synced });
    } catch {
      return failResult('generate-error', 'DSH 未能新建会话，请重试');
    }
  }
  if (input.rest === 'card-check-files') {
    if (input.method !== 'POST') return methodNotAllowed();
    if (!media?.fileUploads?.resolve || !media.liveAgent) return failResult('unsupported', '暂时无法验证附件');
    try {
      const { sessionId, receipts } = JSON.parse(input.body ?? '{}');
      if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 160 || !Array.isArray(receipts) ||
          !receipts.every((receipt) => typeof receipt === 'string' && /^[a-f0-9-]{36}$/i.test(receipt))) {
        return failResult('bad-request', '附件清单无效');
      }
      if (isArchived(sessionId)) return archived();
      const agent = media.liveAgent(sessionId);
      const invalid = receipts.filter((receipt: string) => !agent || !media.fileUploads?.resolve?.(agent, receipt));
      return okResult({ ok: true, invalid });
    } catch {
      return failResult('generate-error', '暂时无法验证附件');
    }
  }
  if (input.rest === 'card-upload') {
    if (input.method !== 'POST') return methodNotAllowed();
    if (!media?.fileUploads) return failResult('unsupported', '附件发送暂不可用');
    try {
      const { sessionId, file } = JSON.parse(input.body ?? '{}');
      if (typeof sessionId !== 'string' || !sessionId || typeof file !== 'string')
        return failResult('bad-request', '请选择会话和文件');
      if (isArchived(sessionId)) return archived();
      const staged = await stageCardFile(media, sessionId, file, input.signal ?? AbortSignal.timeout(120_000));
      return okResult({ ok: true, ...staged });
    } catch (error) {
      return failResult(
        'generate-error',
        '无法添加附件：' + (error instanceof Error && !('path' in error) ? error.message : '读取失败'),
      );
    }
  }
  if (input.rest === 'card-image') {
    if (input.method !== 'GET') return methodNotAllowed();
    const id = input.url.searchParams.get('session') ?? '';
    const key = input.url.searchParams.get('id');
    const source = input.url.searchParams.get('source');
    const child = input.url.searchParams.get('child') ?? undefined;
    const outcome = input.url.searchParams.get('outcome');
    const beforeSeq = historyCursor(input.url.searchParams.get('before'));
    if (!id || isArchived(id)) return archived();
    try {
      const frames = outcome ? cardFeed.result(id, outcome)?.frames :
        beforeSeq !== undefined && controller && !child
          ? cardFeed.historyFrames((await sessionHistoryPage(controller, id, signal, beforeSeq)).events) : undefined;
      if (isArchived(id)) return archived();
      const scoped = outcome || beforeSeq !== undefined;
      if (key) {
        const image = scoped
          ? frames?.find((frame) => frame.media?.some((item) => item.id === key))?.media?.find((item) => item.id === key)
          : cardFeed.media(id, key, child);
        if (image?.mediaType) {
          const data = image.attachment
            ? (await controller?.attachment?.({ sessionId: id, attachment: image.attachment }))?.data
            : image.data;
          if (data) return okResult({ ok: true, mediaType: image.mediaType, data });
        }
      } else if (source && controller && media && (scoped
        ? frames?.some((frame) => markdownSources(frame.text).includes(source))
        : cardFeed.hasMarkdownImage(id, source))) {
        const { items } = await controller.list({}, signal);
        const image = await loadCardImage(media, source, items.find((item) => item.sessionId === id)?.cwd, signal);
        if (image) return okResult({ ok: true, ...image });
      }
    } catch {
      /* Rendering an unavailable image must not fail its conversation. */
    }
    return failResult('generate-error', '图片暂不可用');
  }
  if (input.rest === 'card-interaction') {
    if (input.method !== 'GET' && input.method !== 'POST') return methodNotAllowed();
    if (!desktop) return failResult('unsupported', '待处理操作暂不可用');
    let body: { sessionId?: unknown; key?: unknown; decision?: unknown } | null = null;
    if (input.method === 'POST') {
      try {
        body = JSON.parse(input.body ?? 'null');
      } catch {
        return invalidJson();
      }
    }
    const id = input.method === 'GET' ? input.url.searchParams.get('session') : body?.sessionId;
    if (typeof id !== 'string' || !id || id.length > 160) return failResult('bad-request', '请选择会话');
    if (isArchived(id)) return archived();
    const target = desktop.interaction(id);
    const connected = desktop.selection().connected;
    if (input.method === 'GET') return okResult({ ok: true, connected, interaction: target ?? null });
    if (!connected) return failResult('generate-error', '主界面正在重连，暂时无法处理请求');
    if (!target || target.key !== body?.key) {
      return failResult('bad-request', '这条请求已处理或暂不可用，请刷新后重试');
    }
    const decision = readDecision(target, body.decision);
    if (!decision) return failResult('bad-request', '请填写每个问题的有效答案');
    return (await desktop.decide(target, decision))
      ? okResult({ ok: true })
      : failResult('generate-error', 'DSH 未确认处理，请刷新后查看');
  }
  if (input.rest === 'card-archive') {
    if (input.method !== 'POST') return methodNotAllowed();
    if (!workspace?.archiveSession || !controller) return failResult('unsupported', '会话归档暂不可用');
    let body: { sessionId?: unknown } | null;
    try {
      body = JSON.parse(input.body ?? 'null');
    } catch {
      return invalidJson();
    }
    const id = body?.sessionId;
    if (typeof id !== 'string' || !id || id.length > 160) return failResult('bad-request', '请选择会话');
    if (isArchived(id)) return okResult({ ok: true });
    try {
      const { items } = await controller.list({}, signal);
      if (!items.some((item) => item.sessionId === id && item.origin !== 'subagent')) {
        return failResult('bad-request', '找不到可归档的会话');
      }
      await workspace.archiveSession(id);
      return okResult({ ok: true });
    } catch (error) {
      return failResult(
        'generate-error',
        (error as Error | null)?.name === 'WorkspaceActiveSessionError'
          ? '这条会话正在运行，请先停止任务'
          : 'DSH 未完成归档，请在主界面查看',
      );
    }
  }
  if (input.rest === 'card-stop') {
    if (input.method !== 'POST') return methodNotAllowed();
    if (!controller?.cancel) return failResult('unsupported', '停止任务暂不可用');
    let body: { sessionId?: unknown } | null;
    try {
      body = JSON.parse(input.body ?? 'null');
    } catch {
      return invalidJson();
    }
    const id = body?.sessionId;
    if (typeof id !== 'string' || !id || id.length > 160) return failResult('bad-request', '请选择会话');
    if (isArchived(id)) return archived();
    try {
      const result = controller.cancel({ sessionId: id });
      return result.accepted ? okResult({ ok: true }) : failResult('generate-error', 'DSH 未确认停止');
    } catch {
      return failResult('generate-error', '任务可能已经结束，请刷新后再试');
    }
  }
  if (input.rest === 'card-queue') {
    if (input.method !== 'GET' && input.method !== 'POST') return methodNotAllowed();
    if (!controller?.state || !controller.updateQueue) return failResult('unsupported', '当前 DSH 暂不支持管理排队消息');
    let sessionId: unknown = input.url.searchParams.get('session');
    let itemId: unknown;
    let restoreText: unknown;
    let restoreAttachments: unknown;
    if (input.method === 'POST') {
      try {
        const body = JSON.parse(input.body ?? '{}');
        sessionId = body?.sessionId;
        itemId = body?.itemId;
        restoreText = body?.restoreText;
        restoreAttachments = body?.restoreAttachments;
      } catch {
        return invalidJson();
      }
      if (typeof itemId !== 'string' || !itemId || itemId.length > 160) return failResult('bad-request', '找不到这条排队消息');
    }
    if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 160) return failResult('bad-request', '请选择会话');
    if (isArchived(sessionId)) return archived();
    try {
      const { queue } = await controller.state({ sessionId }, signal);
      if (isArchived(sessionId)) return archived();
      const pending = userQueue(queue);
      if (input.method === 'GET') return okResult({ ok: true, items: pending.map(queuePreview) });
      const item = pending.find((entry) => entry.id === itemId);
      if (typeof itemId !== 'string' || !item) {
        return failResult('bad-request', '这条消息已离开队列，无法撤回');
      }
      const preview = queuePreview(item);
      if (restoreText !== undefined) {
        if (preview.truncated) return failResult('bad-request', '这条消息超过浮窗草稿字数上限');
        if (typeof restoreText !== 'string' || !restoreText.trim() || restoreText !== preview.text ||
          JSON.stringify(restoreAttachments) !== JSON.stringify(preview.attachments)) {
          return failResult('bad-request', '排队消息已修改，请刷新后重新确认');
        }
      }
      const result = await controller.updateQueue({ sessionId, itemId, action: { kind: 'remove' } });
      if (!result.accepted) return failResult('generate-error', 'DSH 未确认撤回，请刷新队列');
      return okResult(restoreText === undefined ? { ok: true } : { ok: true, item: preview });
    } catch (error) {
      if (input.method === 'POST' && error instanceof Error &&
        ((error as Error & { code?: string }).code === 'session/queue-item-not-found' || /no longer pending/i.test(error.message))) {
        return failResult('bad-request', '这条消息已离开队列，无法撤回');
      }
      return failResult('generate-error', input.method === 'GET' ? '读取排队消息失败，请重试' : '撤回失败，请刷新队列后重试');
    }
  }
  if (input.rest === 'card-send') {
    if (input.method !== 'POST') return methodNotAllowed();
    if (!controller) return failResult('unsupported', '会话服务暂不可用');
    let body: { text?: unknown; sessionId?: unknown; requestId?: unknown; receipts?: unknown } | null;
    try {
      body = JSON.parse(input.body ?? 'null');
    } catch {
      return invalidJson();
    }
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
    const receipts: unknown[] = Array.isArray(body?.receipts) ? body.receipts : [];
    if (receipts.some((receipt) => typeof receipt !== 'string' || !/^[a-f0-9-]{36}$/i.test(receipt)))
      return failResult('bad-request', '附件已不可用，请重新添加');
    if ((!text && !receipts.length) || text.length > 32_000 || !sessionId)
      return failResult('bad-request', '请选择会话并填写消息或添加附件');
    const content: Parameters<SessionController['prompt']>[0]['content'][number][] = [];
    if (text) content.push({ type: 'text', text });
    for (const receiptId of new Set(receipts as string[])) content.push({ type: 'file', receiptId });
    if (isArchived(sessionId)) return archived();
    const suppliedId = body?.requestId;
    const requestId = typeof suppliedId === 'string' && /^[a-f0-9-]{36}$/i.test(suppliedId) ? suppliedId : randomUUID();
    try {
      const result = await controller.prompt({ requestId, sessionId, mode: 'queue', content }, signal);
      if (result.accepted !== true) return failResult('generate-error', 'DSH 未确认接收');
      cardFeed.noteSubmission(requestId);
      return okResult({ ok: true });
    } catch (error) {
      if (error instanceof Error && /does not support image input/i.test(error.message)) {
        return failResult('generate-error', '当前模型不支持图片输入，请先切换到支持图片的模型。');
      }
      if (error instanceof Error && (/File was not uploaded for this session/i.test(error.message) ||
        (error as Error & { details?: { reason?: string } }).details?.reason === 'FILE_NOT_STAGED')) {
        return failResult('attachment-expired', '附件已失效，请重新添加后发送。');
      }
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

function readDecision(target: CardInteraction, raw: unknown): CardDecision | undefined {
  const decision = raw as { kind?: unknown; value?: unknown } | null;
  if (decision?.kind !== target.kind) return;
  if (target.kind === 'approval') {
    const value = decision.value;
    return value === 'allowed-once' || value === 'rejected' ? { kind: 'approval', value } : undefined;
  }
  const values = (decision.value as Partial<QuestionAnswer> | null)?.answers;
  if (!Array.isArray(values) || values.length !== target.questions.length) return;
  const answers: QuestionAnswer['answers'] = [];
  for (const item of target.questions) {
    const answer = values.find((value) => value?.id === item.id);
    if (!answer || !Array.isArray(answer.selected)) return;
    const selected = answer.selected;
    const custom = typeof answer.custom === 'string' ? answer.custom.trim() : '';
    if (
      custom.length > 32_000 ||
      (!custom && !selected.length) ||
      (!item.multiSelect && selected.length + Number(Boolean(custom)) > 1) ||
      (item.intent && custom) ||
      new Set(selected).size !== selected.length ||
      selected.some((value) => !item.options?.some((option) => option.label === value))
    )
      return;
    answers.push({ id: item.id, selected, ...(custom ? { custom } : {}) });
  }
  return { kind: 'question', value: { answers } };
}
