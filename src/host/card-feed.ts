import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { desktopReplyKey } from '../shared/card-reply.ts';
import { sessionIdOf, shouldNotifySession } from './notify-events.ts';
import type { HostContext } from './plugin/context.ts';
import { markdownSources, messageMedia, type FrameMedia } from './card-media.ts';

export type CardFrameKind = 'user' | 'assistant' | 'reasoning' | 'tool' | 'question' | 'approval';
export type CardPhase = 'idle' | 'thinking' | 'working' | 'replying' | 'waiting' | 'done' | 'error';
export type CardFrame = { id: string; kind: CardFrameKind; text: string; ok?: boolean; media?: FrameMedia[]; errorText?: string };
export type CardApproval = { id: string; label: string; toolName?: string; callId?: string; reason?: string };
type StreamFrame = { type: string; attemptId: string; chunk?: { type: string; text?: string } };
type SubagentRun = { parentSessionId: string; id: string; runId: string; stopReason?: string };
type SubagentStatus = 'created' | 'running' | 'done' | 'stopped' | 'error';
type SubagentCard = { id: string; label: string; status: SubagentStatus; tools: CardFrame[]; failedToolId?: string };
type FailedTool = { frame: CardFrame; seq?: number; time: number };
type SubmissionState = 'queued' | 'started' | 'discarded';

export type CardSessionInfo = { id: string; phase: CardPhase; updatedAt: number; lastUser: string };

export type CardEvent = { type: string; seq?: number; time?: number; data?: Record<string, unknown>; local?: boolean };
const DISPLAY_LIMIT = 32_000;
const EVENT_LIMIT = 500;
const FRAME_LIMIT = 240;
const CONVERSATION_LIMIT = 60;
const EVENT_TYPES = new Set([
  'turn/start',
  'turn/end',
  'user/message',
  'agent/inbox/spliced',
  'assistant/message',
  'assistant/reasoning',
  'tool/call',
  'tool/result',
  'subagent/catalog',
  'approval/asked',
  'approval/decided',
  'agent/error',
]);

/** 工具调用行：`工具名 · 说明`（说明优先取 args.description，即模型给这次调用写的意图）。 */
const TOOL_DESC_LIMIT = 42;

function toolDescription(raw: unknown): string {
  let args: unknown = raw;
  if (typeof raw === 'string') {
    try {
      args = JSON.parse(raw);
    } catch {
      return '';
    }
  }
  if (!args || typeof args !== 'object') return '';
  const record = args as Record<string, unknown>;
  const pick = (key: string): string => {
    const value = record[key];
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  };
  let text = pick('description') || pick('command') || pick('query') || pick('pattern');
  if (!text) {
    const file = pick('file_path') || pick('path');
    if (file) text = file.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? '';
  }
  if (!text) return '';
  const chars = Array.from(text);
  return chars.length > TOOL_DESC_LIMIT ? chars.slice(0, TOOL_DESC_LIMIT).join('') + '…' : text;
}

const QUESTION_TOOLS = new Set(['ask_user_question', 'request_user_input']);

/** 把 ask_user_question 的参数折成一行提示：问题本体 + 可选答案。 */
function questionText(raw: unknown): string {
  let args: unknown = raw;
  if (typeof raw === 'string') {
    try {
      args = JSON.parse(raw);
    } catch {
      return '';
    }
  }
  const questions = (args as { questions?: unknown } | undefined)?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return '';
  const first = questions[0] as { question?: unknown; header?: unknown; options?: unknown } | undefined;
  const title =
    typeof first?.question === 'string' ? first.question : typeof first?.header === 'string' ? first.header : '';
  const more = questions.length > 1 ? '（共 ' + questions.length + ' 问）' : '';
  const labels = Array.isArray(first?.options)
    ? (first.options as { label?: unknown }[])
        .map((option) => (typeof option?.label === 'string' ? option.label : ''))
        .filter(Boolean)
        .slice(0, 4)
    : [];
  const text = (title.replace(/\s+/g, ' ').trim() + more + (labels.length ? ' · ' + labels.join(' / ') : '')).trim();
  return text.slice(0, DISPLAY_LIMIT);
}

function toolLineText(data: Record<string, unknown> | undefined): string {
  const name = typeof data?.name === 'string' && data.name.trim() ? data.name.trim() : '工具';
  const description = toolDescription(data?.arguments);
  return description ? name + ' · ' + description : name;
}

function messageText(message: unknown, kind: string): string {
  const data = message as { content?: unknown; text?: unknown } | undefined;
  if (typeof data?.content === 'string') return kind === 'text' ? data.content : '';
  if (Array.isArray(data?.content)) {
    return data.content
      .filter((part) => part?.type === kind && typeof part.text === 'string')
      .map((part) => part.text as string)
      .join('\n\n');
  }
  return kind === 'text' && typeof data?.text === 'string' ? data.text : '';
}

function toolFailureSummary(data: Record<string, unknown>): string | undefined {
  const raw = data.error ?? (data.message as { error?: unknown } | undefined)?.error;
  const detail = typeof raw === 'string' ? raw : (raw as { message?: unknown } | undefined)?.message;
  const text = (messageText(data.message, 'text') || messageText(data, 'text') || (typeof detail === 'string' ? detail : '')).trim();
  return text.length > 4_000 ? text.slice(0, 4_000) + '…' : text || undefined;
}

function requestIdOf(message: unknown): string | undefined {
  const source = (message as { source?: { kind?: string; rpcId?: unknown } } | undefined)?.source;
  return source?.kind === 'user' && typeof source.rpcId === 'string' ? source.rpcId : undefined;
}

function retainedEventKind(event: CardEvent): string | undefined {
  if (event.type === 'turn/start') return 'start';
  if (event.type === 'turn/end' || event.type === 'agent/error') return 'end';
  if (event.type !== 'user/message') return undefined;
  const message = (event.data?.message ?? event.data) as { source?: { kind?: string } } | undefined;
  return message?.source?.kind === 'goal' ? undefined : 'prompt';
}

function reduceEvents(events: readonly CardEvent[]) {
  const frames: CardFrame[] = [];
  const pendingTools = new Map<unknown, CardFrame>();
  let phase: CardPhase = 'idle';
  let lastUser = '';
  let startedAt = 0;
  let turnSeq: number | undefined;
  let replyId: string | undefined;
  let finishedAt = 0;
  let finishedTools = 0;
  let lastFailedTool: FailedTool | undefined;
  const approvals = new Map<string, CardApproval>();
  const submissions = new Map<string, SubmissionState>();
  const subagentLabels = new Map<string, string>();
  for (const [index, event] of events.entries()) {
    const data = event.data ?? {};
    const push = (kind: CardFrameKind, value: string, message?: unknown): CardFrame => {
      const text = value.trim();
      const frame = {
        id: String(event.seq ?? -index - 1) + ':' + kind,
        kind,
        text: text.length > DISPLAY_LIMIT ? text.slice(0, DISPLAY_LIMIT) + '…' : text,
      };
      const media = messageMedia(message, frame.id);
      if (text || media.length) frames.push(media.length ? { ...frame, media } : frame);
      return frame;
    };
    switch (event.type) {
      case 'turn/start':
        approvals.clear();
        pendingTools.clear();
        startedAt = event.time ?? 0;
        turnSeq = event.seq;
        replyId = undefined;
        finishedAt = 0;
        finishedTools = 0;
        phase = 'thinking';
        break;
      case 'agent/inbox/spliced':
        if (Array.isArray(data.inserted)) {
          for (const message of data.inserted) {
            const requestId = requestIdOf(message);
            if (requestId && !submissions.has(requestId)) submissions.set(requestId, 'queued');
          }
        }
        break;
      case 'user/message': {
        const message = data.message ?? data;
        const source = (message as { source?: { kind?: string } }).source;
        // 只跳过目标续跑（goal）这类系统注入；用户从主窗口/浮窗发的消息都要显示。
        if (source && source.kind === 'goal') break;
        const requestId = requestIdOf(message);
        if (requestId) submissions.set(requestId, 'started');
        const text = messageText(message, 'text');
        push('user', text, message);
        if (text) lastUser = text.replace(/\s+/g, ' ').slice(0, 72);
        if (!startedAt || finishedAt) {
          startedAt = event.time ?? 0;
          turnSeq = event.seq;
          replyId = undefined;
          finishedAt = 0;
          finishedTools = 0;
        }
        phase = 'thinking';
        break;
      }
      case 'assistant/message': {
        push('reasoning', messageText(data.message, 'reasoning'));
        const reply = push('assistant', messageText(data.message, 'text'), data.message);
        if (frames[frames.length - 1]?.id === reply.id) replyId = event.seq === undefined ? undefined : reply.id;
        phase = 'working';
        break;
      }
      case 'assistant/reasoning': {
        const text = data.reasoning ?? data.thinking;
        const last = frames[frames.length - 1];
        if (typeof text === 'string' && text.trim()) {
          if (last?.kind === 'reasoning') last.text = text.trim().slice(0, DISPLAY_LIMIT);
          else push('reasoning', text);
        }
        phase = 'thinking';
        break;
      }
      case 'tool/call': {
        const callId = data.toolCallId ?? data.callId ?? data.id;
        const toolName = typeof data.name === 'string' ? data.name : '';
        if (QUESTION_TOOLS.has(toolName)) {
          const frame = push('question', questionText(data.arguments) || '需要你回答一个问题');
          pendingTools.set(callId, frame);
          phase = 'working';
          break;
        }
        const frame = push('tool', toolLineText(data));
        pendingTools.set(callId, frame);
        phase = 'working';
        break;
      }
      case 'tool/result': {
        const result = data.message as { toolCallId?: unknown; isError?: boolean } | undefined;
        const id = result?.toolCallId ?? data.toolCallId ?? data.callId ?? data.id;
        const frame = pendingTools.get(id);
        if (frame) {
          frame.ok = (result?.isError ?? data.isError) !== true;
          const media = messageMedia(data.message, frame.id);
          if (media.length) frame.media = media;
          if (frame.kind === 'tool' && frame.ok === false) {
            frame.errorText = toolFailureSummary(data);
            lastFailedTool = { frame, seq: event.seq, time: event.time ?? 0 };
          }
          finishedTools += 1;
        }
        pendingTools.delete(id);
        break;
      }
      case 'subagent/catalog':
        if (typeof data.childId === 'string') {
          const label = [data.label, data.name].find((value) => typeof value === 'string' && value.trim());
          subagentLabels.set(data.childId, typeof label === 'string' ? label.trim().slice(0, 140) : '');
        }
        break;
      case 'approval/asked': {
        const toolName = typeof data.toolName === 'string' ? data.toolName : undefined;
        const reason = typeof data.reason === 'string' ? data.reason : undefined;
        const label = reason || toolName || '需要授权';
        const id = typeof data.id === 'string' ? data.id : String(event.seq ?? index);
        approvals.set(id, {
          id,
          toolName,
          label,
          reason,
          callId: typeof data.callId === 'string' ? data.callId : undefined,
        });
        push('approval', label);
        phase = 'working';
        break;
      }
      case 'approval/decided':
        if (typeof data.id === 'string') approvals.delete(data.id);
        else approvals.clear();
        phase = 'working';
        break;
      case 'turn/end': {
        const kind = (data.reason as { kind?: string } | undefined)?.kind;
        approvals.clear();
        pendingTools.clear();
        finishedAt = event.time ?? 0;
        phase =
          kind === 'error' || kind === 'max-tokens'
            ? 'error'
            : kind === 'completed' || kind === undefined
              ? 'done'
              : 'idle';
        break;
      }
      case 'agent/error':
        approvals.clear();
        pendingTools.clear();
        finishedAt = event.time ?? 0;
        phase = 'error';
        break;
    }
  }
  // 过程帧按窗口裁剪，但用户消息/助手回复额外保留，避免“会话看起来不完整”。
  const tail = frames.slice(-FRAME_LIMIT);
  const tailIds = new Set(tail.map((frame) => frame.id));
  const keepConversation = frames
    .filter((frame) => (frame.kind === 'user' || frame.kind === 'assistant') && !tailIds.has(frame.id))
    .slice(-CONVERSATION_LIMIT);
  const keepIds = new Set([...tailIds, ...keepConversation.map((frame) => frame.id)]);
  const questions = Array.from(pendingTools).filter(([, frame]) => frame.kind === 'question');
  const firstQuestion = questions[0]?.[0];
  const questionIds = questions.map(([id]) => id).filter((id): id is string => typeof id === 'string');
  return {
    frames: frames.filter((frame) => keepIds.has(frame.id)),
    phase,
    approvals: [...approvals.values()],
    lastUser,
    submissions,
    subagentLabels,
    startedAt,
    turnSeq,
    replyId,
    finishedAt,
    finishedTools,
    lastFailedTool,
    waitingQuestions: questions.length,
    waitingQuestionCallId: typeof firstQuestion === 'string' ? firstQuestion : undefined,
    waitingQuestionCallIds: questionIds,
    activeTool: Array.from(pendingTools.values()).pop()?.text,
  };
}

async function readResult(
  outcome: { outcomeId: string; sessionId: string; terminalSeq?: number; startedAt: number; finishedAt: number; phase: CardPhase },
  load: (options: { throughSeq?: number; beforeSeq?: number }) => Promise<{ events: CardEvent[]; hasMore?: boolean }>,
) {
  const token = outcome.outcomeId.slice(outcome.sessionId.length + 1);
  const startSeq = /^turn-\d+$/.test(token) ? Number(token.slice(5)) : undefined;
  const throughSeq = outcome.terminalSeq;
  let beforeSeq: number | undefined;
  let terminal: CardEvent | undefined;
  let events: CardEvent[] = [];
  // A single turn can span more than ten pages of recent events; keep walking
  // back until the turn start (or until the caller's explicit startSeq).
  for (let page = 0; page < 200; page += 1) {
    const { events: records, hasMore } = await load({ throughSeq, beforeSeq });
    const first = records[0]?.seq;
    if (first === undefined || (beforeSeq !== undefined && first >= beforeSeq)) break;
    beforeSeq = first;
    if (!terminal) {
      for (let index = records.length - 1; index >= 0; index -= 1) {
        const event = records[index];
        const terminalEvent = event.type === 'turn/end' || (outcome.phase === 'error' && event.type === 'agent/error');
        if (terminalEvent && (throughSeq === undefined ? event.time === outcome.finishedAt : event.seq === throughSeq)) {
          terminal = event;
          events = records.slice(0, index + 1);
          break;
        }
      }
    } else events = [...records, ...events];
    if (terminal) {
      let turn = events.findIndex((event) => (
        startSeq !== undefined ? event.seq === startSeq :
          (event.type === 'turn/start' || event.type === 'user/message') && event.time === outcome.startedAt
      ));
      // Older versions could have already discarded the start before recording an outcome.
      if (!outcome.startedAt && startSeq === undefined) {
        for (let index = events.length - 2; index >= 0; index -= 1) {
          if (events[index].type === 'turn/end') break;
          if (events[index].type === 'turn/start') {
            turn = index;
            break;
          }
        }
      }
      if (turn >= 0) {
        const scoped = events.slice(turn);
        if (scoped.slice(1, -1).some((event) => event.type === 'turn/start')) return undefined;
        const frames = reduceEvents(scoped).frames.filter((frame) => frame.kind === 'assistant');
        const reason = terminal.data?.reason as { kind?: string; error?: { message?: string } | string; message?: string } | undefined;
        const error = terminal.data?.error ?? reason?.error ?? reason?.message;
        const message = typeof error === 'string' ? error : (error as { message?: unknown } | undefined)?.message;
        return {
          frames,
          error: outcome.phase === 'error' ? (
            typeof message === 'string' && message.trim() ? message.slice(0, DISPLAY_LIMIT) :
              reason?.kind === 'max-tokens' ? '达到输出上限' : '这一轮运行出错，DSH 没有提供具体错误。'
          ) : '',
        };
      }
    }
    if (!hasMore || (startSeq !== undefined && first <= startSeq)) break;
  }
  return undefined;
}

export function createCardFeed({
  ctx,
  log,
  outcomePath,
}: {
  ctx: HostContext;
  log: { warn(message: string): void };
  outcomePath?: string;
}) {
  type Card = {
    events: CardEvent[];
    updatedAt: number;
    nativeRunning?: boolean;
    nativeStartedAt?: number;
    view: ReturnType<typeof reduceEvents>;
    /** Catalog labels outlive the bounded event window and the 60-child tool cache. */
    subagentLabels: Map<string, string>;
    revision: number;
    transcriptRevision: number;
    lastFailedTool?: FailedTool;
    stream?: { id: string; text: string };
    discarded: Set<string>;
    childTools: Map<string, Card>;
    subagentRuns: Map<string, { runId: string; status: SubagentStatus; startedAt: number }>;
  };
  const cards = new Map<string, Card>();
  const transcriptEpoch = randomUUID();
  const createdSessions = new Set<string>();
  type Outcome = ReturnType<typeof progressOf> & {
    outcomeId: string;
    terminalSeq?: number;
    replyId?: string;
    nativeReplyKey?: string;
  };
  const outcomes = new Map<string, Outcome>();
  const results = new Map<string, { frames: CardFrame[]; error: string }>();
  const unread = new Set<string>();
  const resolvingDesktopReplies = new Set<string>();
  const checkedDesktopReplies = new WeakSet<Outcome>();
  const desktopReplyAttempts = new WeakMap<Outcome, { attempts: number; retryAt: number }>();
  if (outcomePath) {
    try {
      const saved = JSON.parse(readFileSync(outcomePath, 'utf8')) as unknown;
      if (Array.isArray(saved))
        for (const item of saved.slice(-60)) {
          if (
            !item ||
            typeof item.outcomeId !== 'string' ||
            typeof item.sessionId !== 'string' ||
            !Number.isFinite(item.finishedAt) ||
            (item.phase !== 'done' && item.phase !== 'error')
          )
            continue;
          outcomes.set(item.outcomeId, item);
          unread.add(item.outcomeId);
        }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log.warn('[DSH 会话浮窗] 无法恢复未读结果');
    }
  }

  function unreadOutcomes() {
    return Array.from(outcomes.values()).filter((item) => unread.has(item.outcomeId));
  }

  function persistUnread() {
    if (!outcomePath) return;
    try {
      mkdirSync(dirname(outcomePath), { recursive: true });
      writeFileSync(outcomePath + '.tmp', JSON.stringify(unreadOutcomes()), 'utf8');
      renameSync(outcomePath + '.tmp', outcomePath);
    } catch {
      log.warn('[DSH 会话浮窗] 无法保存未读结果');
    }
  }
  const waiters = new Set<(dispose?: boolean) => void>();
  let revision = 0;
  let eventCount = 0;
  let lastType: string | null = null;

  function visibleFrames(frames: CardFrame[]): CardFrame[] {
    return frames.map((frame) =>
      frame.media
        ? { ...frame, media: frame.media.map(({ id, name, mediaType }) => ({ id, name, mediaType })) }
        : frame,
    );
  }

  function cardOf(id: string, collection = cards): Card {
    const found = collection.get(id);
    if (found) return found;
    const view = reduceEvents([]);
    const card: Card = {
      events: [],
      updatedAt: 0,
      nativeRunning: typeof ctx.agents?.get === 'function' ? ctx.agents.get(id)?.status === 'running' : undefined,
      view,
      subagentLabels: new Map(),
      revision: 0,
      transcriptRevision: 0,
      discarded: new Set(),
      subagentRuns: new Map(),
      childTools: new Map(),
    };
    collection.set(id, card);
    return card;
  }

  function update(card: Card, events: readonly unknown[], changedCard = card): void {
    const added = events.filter((value): value is CardEvent => {
      const event = value as CardEvent | null;
      return Boolean(event && EVENT_TYPES.has(event.type));
    });
    if (!added.length) return;
    const sequenced = new Map<number, CardEvent>();
    const transient: CardEvent[] = [];
    for (const event of [...card.events, ...added]) {
      if (typeof event.seq === 'number') sequenced.set(event.seq, event);
      else transient.push(event);
    }
    const durable = [...sequenced.entries()].sort(([a], [b]) => a - b).map(([, event]) => event);
    const timeline = [...durable, ...transient];
    const cutoff = Math.max(0, timeline.length - EVENT_LIMIT);
    const anchors = new Map<string, number>();
    for (let index = 0; index < cutoff; index += 1) {
      const kind = retainedEventKind(timeline[index]);
      if (kind) anchors.set(kind, index);
    }
    card.events = [...Array.from(anchors.values()).sort((a, b) => a - b).map((index) => timeline[index]), ...timeline.slice(cutoff)];
    const view = reduceEvents(card.events);
    for (const [id, label] of view.subagentLabels) {
      if (label) card.subagentLabels.set(id, label);
    }
    for (const [id, label] of card.subagentLabels) {
      if (label && !view.subagentLabels.get(id)) view.subagentLabels.set(id, label);
    }
    card.view = view;
    const recentFailure = cutoff > 0 && added.length > 1 && changedCard !== card
      ? reduceEvents(timeline).lastFailedTool : card.view.lastFailedTool;
    const retainedFailure = card.lastFailedTool;
    if (recentFailure && (!retainedFailure ||
      (recentFailure.seq !== undefined && retainedFailure.seq !== undefined
        ? recentFailure.seq >= retainedFailure.seq : recentFailure.time >= retainedFailure.time))) {
      card.lastFailedTool = recentFailure;
    }
    changed(changedCard);
  }

  function invalidate(): void {
    revision += 1;
    for (const wake of waiters) wake();
  }

  function changed(card: Card, transcriptChanged = true): void {
    card.revision = revision + 1;
    if (transcriptChanged) card.transcriptRevision = card.revision;
    invalidate();
  }

  const runningPhases = new Set<CardPhase>(['thinking', 'working', 'replying', 'waiting']);
  function phaseOf(card: Card): CardPhase {
    const phase =
      card.view.approvals.length || card.view.waitingQuestions
        ? 'waiting'
        : card.stream
          ? card.stream.text
            ? 'replying'
            : 'thinking'
          : card.view.phase;
    if (card.nativeRunning === false && runningPhases.has(phase)) return 'idle';
    if (
      card.nativeRunning &&
      (phase === 'idle' ||
        ((phase === 'done' || phase === 'error') && (card.nativeStartedAt ?? 0) >= card.view.finishedAt))
    )
      return 'working';
    return phase;
  }

  function recordNativeStatus(agent: { session: unknown }, status: 'running' | 'idle'): void {
    const id = sessionIdOf(agent.session);
    if (id === 'unknown' || !shouldNotifySession(agent.session)) return;
    const running = status === 'running';
    const existing = cards.get(id);
    if (!existing && !running) return;
    const card = existing ?? cardOf(id);
    if (existing && card.nativeRunning === running) return;
    card.nativeRunning = running;
    card.updatedAt = Date.now();
    if (running) card.nativeStartedAt = card.updatedAt;
    else card.stream = undefined;
    changed(card);
  }

  function list(): CardSessionInfo[] {
    return [...cards.entries()]
      .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
      .map(([id, card]) => ({
        id,
        updatedAt: card.updatedAt,
        phase: phaseOf(card),
        lastUser: card.view.lastUser,
      }));
  }

  function subagentTools(card: Card | undefined): CardFrame[] {
    const tools = (card?.view.frames ?? []).filter((frame) => frame.kind === 'tool');
    const recent = tools.slice(-30);
    const failed = card?.lastFailedTool?.frame;
    if (failed && !recent.some((frame) => frame.id === failed.id)) recent.unshift(failed);
    return visibleFrames(recent);
  }

  function subagentsOf(card: Card): SubagentCard[] {
    const ids = new Set([...card.subagentLabels.keys(), ...card.subagentRuns.keys()]);
    return [...ids]
      .reverse()
      .map((id) => ({
        id,
        label: card.subagentLabels.get(id) || '任务 ' + id.slice(-6),
        status: card.subagentRuns.get(id)?.status ?? historicalChildStatus(card.childTools.get(id)),
        tools: subagentTools(card.childTools.get(id)),
        failedToolId: card.childTools.get(id)?.lastFailedTool?.frame.id,
      }))
      .sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running'));
  }

  function historicalChildStatus(child: Card | undefined): SubagentStatus {
    if (child?.view.phase === 'done') return 'done';
    if (child?.view.phase === 'error') return 'error';
    if (child?.view.finishedAt) return 'stopped';
    return child?.view.startedAt ? 'running' : 'created';
  }

  function progressOf(sessionId: string, card: Card) {
    const { view } = card;
    const phase = phaseOf(card);
    const activeAgents = Array.from(card.subagentRuns.values()).filter((item) => item.status === 'running');
    const delegated = activeAgents.length > 0 && (phase === 'idle' || phase === 'done');
    const active = delegated || runningPhases.has(phase);
    return {
      sessionId,
      phase: delegated ? ('working' as const) : phase,
      runId: !active || delegated || !view.finishedAt ? view.turnSeq : undefined,
      updatedAt: card.updatedAt,
      startedAt: delegated
        ? Math.min(...activeAgents.map((item) => item.startedAt))
        : active && (!view.startedAt || view.finishedAt)
          ? (card.nativeStartedAt ?? 0)
          : view.startedAt,
      finishedAt: active ? 0 : view.finishedAt,
      finishedTools: view.finishedTools,
      activeTool: phase === 'working' ? view.activeTool : undefined,
      activeAgents: activeAgents.length,
      lastUser: view.lastUser,
      approvals: active ? view.approvals : [],
      waitingQuestions: active ? view.waitingQuestions : 0,
      waitingQuestionCallId: active ? view.waitingQuestionCallId : undefined,
      waitingQuestionCallIds: active ? view.waitingQuestionCallIds : [],
    };
  }

  function progress() {
    return Array.from(cards, ([sessionId, card]) => progressOf(sessionId, card));
  }

  function recordOutcome(sessionId: string, card: Card, terminalSeq?: number): void {
    const { phase, finishedAt, startedAt, turnSeq, replyId } = card.view;
    if (!finishedAt || !['idle', 'done', 'error'].includes(phase)) return;
    const key = sessionId + ':' + (turnSeq === undefined ? 'time-' + (startedAt || finishedAt) : 'turn-' + turnSeq);
    if (outcomes.get(key)?.phase === 'error' && phase === 'idle') return;
    const first = !outcomes.has(key);
    results.delete(key);
    outcomes.delete(key);
    outcomes.set(key, {
      ...progressOf(sessionId, card),
      outcomeId: key,
      runId: turnSeq,
      terminalSeq,
      replyId,
      nativeReplyKey: nativeKeyOfReply(replyId, card.events),
      phase,
      startedAt,
      finishedAt,
      activeTool: undefined,
      approvals: [],
    });
    let changedUnread = first && (phase === 'done' || phase === 'error');
    if (changedUnread) unread.add(key);
    if (outcomes.size > 60) {
      const oldest = [...outcomes.keys()].find((item) => !unread.has(item)) ?? outcomes.keys().next().value;
      if (oldest) {
        outcomes.delete(oldest);
        results.delete(oldest);
        changedUnread = unread.delete(oldest) || changedUnread;
      }
    }
    if (changedUnread || unread.has(key)) persistUnread();
  }

  function nativeKeyOfReply(replyId: string | undefined, events: readonly CardEvent[]): string | undefined {
    const match = /^(\d+):assistant$/.exec(replyId ?? '');
    if (!match) return undefined;
    const seq = Number(match[1]);
    const reply = events.find((event) => event.seq === seq && event.type === 'assistant/message');
    return desktopReplyKey(reply?.data?.turn, reply?.data?.step);
  }

  function readCompletions(sessionId: string, observed: readonly string[]): void {
    let changed = false;
    for (const item of unreadOutcomes()) {
      if (item.sessionId !== sessionId || item.phase !== 'done') continue;
      if (observed.includes(item.outcomeId) && unread.delete(item.outcomeId)) changed = true;
    }
    if (changed) {
      persistUnread();
      invalidate();
    }
  }

  async function readDesktopReplies(
    sessionId: string,
    keys: readonly string[],
    load: (options: { throughSeq?: number; beforeSeq?: number; maxMessages?: number }) => Promise<{
      events: CardEvent[];
      hasMore?: boolean;
    }>,
  ) {
    const items = unreadOutcomes().filter((item) => item.sessionId === sessionId && item.phase === 'done');
    const seen: string[] = [];
    const unknown: Outcome[] = [];
    const events = cards.get(sessionId)?.events ?? [];
    for (const item of items) {
      item.nativeReplyKey ??= nativeKeyOfReply(item.replyId, events);
      if (item.nativeReplyKey) {
        if (keys.includes(item.nativeReplyKey)) seen.push(item.outcomeId);
      } else if (!checkedDesktopReplies.has(item)) {
        const attempt = desktopReplyAttempts.get(item);
        if (!attempt || (attempt.attempts < 3 && Date.now() >= attempt.retryAt)) unknown.push(item);
      }
    }
    if (seen.length) readCompletions(sessionId, seen);
    if (!unknown.length || resolvingDesktopReplies.has(sessionId)) return;
    resolvingDesktopReplies.add(sessionId);
    try {
      for (const item of unknown) {
        if (!unread.has(item.outcomeId)) continue;
        let replyId = item.replyId;
        if (!replyId) {
          const result = await readResult(item, load);
          replyId = result?.frames[result.frames.length - 1]?.id;
        }
        const seq = Number(/^(\d+):assistant$/.exec(replyId ?? '')?.[1]);
        if (Number.isSafeInteger(seq)) {
          const page = await load({ throughSeq: seq, maxMessages: 1 });
          item.nativeReplyKey = nativeKeyOfReply(replyId, page.events);
        }
        if (item.nativeReplyKey) {
          checkedDesktopReplies.add(item);
        } else {
          const attempts = (desktopReplyAttempts.get(item)?.attempts ?? 0) + 1;
          desktopReplyAttempts.set(item, {
            attempts,
            retryAt: Date.now() + Math.min(30_000, 1_000 * 2 ** (attempts - 1)),
          });
          if (attempts >= 3) checkedDesktopReplies.add(item);
        }
        if (outcomes.get(item.outcomeId) === item && item.nativeReplyKey && keys.includes(item.nativeReplyKey)) {
          readCompletions(sessionId, [item.outcomeId]);
        }
      }
    } catch {
      // A transient journal error leaves the reminder available for the next heartbeat.
    } finally {
      resolvingDesktopReplies.delete(sessionId);
    }
  }

  const cardSubmissions = new Set<string>();

  function noteSubmission(requestId: string) {
    cardSubmissions.add(requestId);
    if (cardSubmissions.size > 40) cardSubmissions.delete(cardSubmissions.values().next().value as string);
  }

  function snapshot(sessionId?: string) {
    const sessions = list();
    const scoped = sessionId || undefined;
    const id = scoped ?? sessions[0]?.id ?? null;
    const card = id ? cards.get(id) : undefined;
    return {
      sessionId: id,
      revision: scoped ? (card?.revision ?? 0) : revision,
      transcriptRevision: transcriptEpoch + ':' + (card?.transcriptRevision ?? 0),
      sessions,
      frames: card ? visibleFrames(card.view.frames) : [],
      phase: card ? phaseOf(card) : 'idle',
      stream: card?.stream ? { ...card.stream } : null,
      approvals: card?.view.approvals ?? [],
      subagents: card ? subagentsOf(card) : [],
      unreadCompletions: unreadOutcomes()
        .filter((item) => item.sessionId === id && item.phase === 'done')
        .map((item) => item.outcomeId),
      unreadReplies: unreadOutcomes().flatMap((item) => {
        if (item.sessionId !== id || item.phase !== 'done') return [];
        const latest = card?.view;
        const sameTurn = latest?.finishedAt === item.finishedAt && latest.phase === 'done';
        const reply = item.replyId ?? (sameTurn ? latest.replyId : undefined);
        return reply ? [[item.outcomeId, reply]] : [];
      }),
      submissions: card
        ? [
            ...Array.from(card.view.submissions.entries()).slice(-60),
            ...Array.from(card.discarded, (id) => [id, 'discarded'] as const),
          ]
        : [],
    };
  }

  function recordSubagent(run: SubagentRun, done: boolean): void {
    if (!run.parentSessionId || !run.id || !run.runId) return;
    const card = cardOf(run.parentSessionId);
    const previous = card.subagentRuns.get(run.id);
    if (done && previous?.runId && previous.runId !== run.runId) return;
    const status: SubagentStatus = !done
      ? 'running'
      : run.stopReason === 'completed'
        ? 'done'
        : run.stopReason === 'aborted'
          ? 'stopped'
          : 'error';
    card.subagentRuns.delete(run.id);
    card.updatedAt = Date.now();
    card.subagentRuns.set(run.id, {
      runId: run.runId,
      status,
      startedAt: previous?.runId === run.runId ? previous.startedAt : card.updatedAt,
    });
    if (card.subagentRuns.size > 60) {
      const oldest = [...card.subagentRuns].find(([, item]) => item.status !== 'running');
      if (oldest) {
        card.subagentRuns.delete(oldest[0]);
        card.childTools.delete(oldest[0]);
      }
    }
    changed(card);
  }

  function recordChildEvent(session: unknown, id: string, event: CardEvent): void {
    const header = (session as { header?: { parentSession?: unknown; delegationDepth?: unknown } }).header;
    const parentId = header?.parentSession;
    if (typeof parentId !== 'string' || !parentId || (Number(header?.delegationDepth) || 1) > 1) return;
    if (!['tool/call', 'tool/result', 'turn/start', 'turn/end', 'agent/error'].includes(event.type)) return;
    const parent = cardOf(parentId);
    const child = cardOf(id, parent.childTools);
    update(child, [event], parent);
  }

  ctx.effect(() => {
    const disposeEvents = ctx.on(
      'session/event',
      (session: unknown, value: unknown) => {
        const id = sessionIdOf(session);
        const event = value as CardEvent | null;
        if (id === 'unknown' || !event) return;
        if (!shouldNotifySession(session)) {
          recordChildEvent(session, id, event);
          return;
        }
        eventCount += 1;
        lastType = event.type;
        if (!EVENT_TYPES.has(event.type)) return;
        const message = (event.data as { message?: unknown } | undefined)?.message ?? event.data;
        const local =
          event.type === 'user/message' &&
          (() => {
            const rid = requestIdOf(message);
            return !!rid && cardSubmissions.has(rid);
          })();
        try {
          const card = cardOf(id);
          card.updatedAt = Date.now();
          if (['assistant/message', 'turn/end', 'agent/error'].includes(event.type)) card.stream = undefined;
          update(card, [{ ...event, local, time: event.time ?? card.updatedAt }]);
          if (event.type === 'turn/end' || event.type === 'agent/error') recordOutcome(id, card, event.seq);
        } catch (error) {
          log.warn('[DSH 会话浮窗] 读取会话事件失败：' + String(error));
        }
      },
      { global: true },
    );
    const disposeStream = ctx.on(
      'agent/assistant-stream',
      ({ agent, frame }: { agent: { session: unknown }; frame: StreamFrame }) => {
        const id = sessionIdOf(agent.session);
        if (id === 'unknown' || !shouldNotifySession(agent.session)) return;
        const card = cardOf(id);
        if (frame.type === 'start') {
          card.stream = { id: frame.attemptId, text: '' };
        } else if (card.stream?.id !== frame.attemptId) {
          return;
        } else if (frame.type === 'end') {
          card.stream = undefined;
        } else if (frame.type === 'chunk' && frame.chunk?.type === 'text-delta' && frame.chunk.text) {
          if (card.stream.text.length >= DISPLAY_LIMIT) return;
          card.stream.text = (card.stream.text + frame.chunk.text).slice(0, DISPLAY_LIMIT);
        } else {
          return;
        }
        card.updatedAt = Date.now();
        changed(card, false);
      },
      { global: true },
    );
    const disposeStatus = ctx.on(
      'agent/status',
      ({ agent, status }: { agent: { session: unknown }; status: 'running' | 'idle' }) => {
        recordNativeStatus(agent, status);
      },
      { global: true },
    );
    for (const agent of ctx.agents?.list?.() ?? [])
      if (agent.status === 'running') recordNativeStatus(agent, 'running');
    const disposeDiscarded = ctx.on(
      'agent/inbox/discarded',
      ({ agent, message }: { agent: { session: unknown }; message: unknown }) => {
        const id = sessionIdOf(agent.session);
        const requestId = requestIdOf(message);
        if (id === 'unknown' || !requestId || !shouldNotifySession(agent.session)) return;
        const card = cardOf(id);
        card.discarded.add(requestId);
        if (card.discarded.size > 60) {
          const oldest = card.discarded.values().next().value;
          if (oldest) card.discarded.delete(oldest);
        }
        changed(card);
      },
      { global: true },
    );
    const disposeSubagentStart = ctx.on('subagent/start', (run: SubagentRun) => recordSubagent(run, false), {
      global: true,
    });
    const disposeSubagentEnd = ctx.on('subagent/end', (run: SubagentRun) => recordSubagent(run, true), {
      global: true,
    });
    return () => {
      disposeEvents();
      disposeSubagentStart();
      disposeSubagentEnd();
      disposeStream();
      disposeDiscarded();
      disposeStatus();
      for (const wake of waiters) wake(true);
    };
  }, 'DSH 会话浮窗事件');

  function waitForRevision(since: number, timeoutMs: number, sessionId?: string, signal?: AbortSignal) {
    const readRevision = () => (sessionId ? (cards.get(sessionId)?.revision ?? 0) : revision);
    if (readRevision() !== since || timeoutMs <= 0 || signal?.aborted) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const finish = () => {
        waiters.delete(wake);
        clearTimeout(timer);
        signal?.removeEventListener('abort', finish);
        resolve();
      };
      const wake = (dispose?: boolean) => {
        if (dispose || readRevision() !== since) finish();
      };
      const timer = setTimeout(finish, timeoutMs);
      waiters.add(wake);
      signal?.addEventListener('abort', finish, { once: true });
    });
  }

  return {
    list,
    snapshot,
    noteSubmission,
    noteCreatedSession: (id: string) => createdSessions.add(id),
    createdSession: (id: string) => createdSessions.has(id),
    media(sessionId: string, mediaId: string, childId?: string): FrameMedia | undefined {
      const card = cards.get(sessionId);
      const owner = childId ? card?.childTools.get(childId) : card;
      for (const frame of owner?.view.frames ?? []) {
        const value = frame.media?.find((item) => item.id === mediaId);
        if (value) return value;
      }
      return owner?.lastFailedTool?.frame.media?.find((item) => item.id === mediaId);
    },
    hasMarkdownImage(sessionId: string, source: string): boolean {
      const card = cards.get(sessionId);
      return Boolean(
        card?.view.frames.some((frame) => markdownSources(frame.text).includes(source)) ||
        (card?.stream && markdownSources(card.stream.text).includes(source)),
      );
    },
    progress,
    outcomes: () => Array.from(outcomes.values()),
    result(sessionId: string, outcomeId: string) {
      return outcomes.get(outcomeId)?.sessionId === sessionId ? results.get(outcomeId) : undefined;
    },
    async loadResult(
      sessionId: string,
      outcomeId: string,
      load: (options: { throughSeq?: number; beforeSeq?: number }) => Promise<{
        events: CardEvent[];
        hasMore?: boolean;
      }>,
    ) {
      const outcome = outcomes.get(outcomeId);
      if (outcome?.sessionId !== sessionId) return undefined;
      const cached = results.get(outcomeId);
      if (cached) return { ...cached, frames: visibleFrames(cached.frames) };
      const result = await readResult(outcome, load);
      if (result && outcomes.get(outcomeId) === outcome) {
        results.set(outcomeId, result);
        if (results.size > 6) results.delete(results.keys().next().value as string);
      }
      return result && { ...result, frames: visibleFrames(result.frames) };
    },
    unreadOutcomes,
    readCompletions,
    readDesktopReplies,
    readOutcome(sessionId: string, outcomeId: string): boolean {
      if (outcomes.get(outcomeId)?.sessionId !== sessionId) return false;
      if (unread.delete(outcomeId)) {
        persistUnread();
        invalidate();
      }
      return true;
    },
    revision: () => revision,
    waitForRevision,
    invalidate,
    stats: () => ({ events: eventCount, sessions: cards.size, lastType }),
    loadHistory(id: string, events: readonly CardEvent[]): void {
      const card = cardOf(id);
      card.updatedAt = Math.max(card.updatedAt, Date.now());
      update(card, events);
    },
    historyFrames(events: readonly CardEvent[]) {
      return reduceEvents(events).frames;
    },
    visibleFrames,
    hasSubagent(parentId: string, childId: string): boolean {
      const parent = cards.get(parentId);
      return Boolean(parent && (parent.subagentLabels.has(childId) || parent.subagentRuns.has(childId)));
    },
    loadSubagentHistory(parentId: string, childId: string, load: () => Promise<readonly unknown[]>): Promise<void> {
      const parent = cardOf(parentId);
      const child = cardOf(childId, parent.childTools);
      return load()
        .then((values) => {
          const events = values as readonly CardEvent[];
          let inherited = events.length - 1;
          for (; inherited >= 0; inherited -= 1) {
            const event = events[inherited];
            if (event.type === 'session/end-seed' && event.data?.inherited === true) break;
          }
          const toolEvents = events
            .slice(inherited + 1)
            .filter((event) =>
              ['tool/call', 'tool/result', 'turn/start', 'turn/end', 'agent/error'].includes(event.type),
            );
          update(child, toolEvents, parent);
        });
    },
    async waitForChange(since: number, timeoutMs: number, sessionId?: string, signal?: AbortSignal) {
      await waitForRevision(since, timeoutMs, sessionId, signal);
      return snapshot(sessionId);
    },
  };
}

export type CardFeed = ReturnType<typeof createCardFeed>;
