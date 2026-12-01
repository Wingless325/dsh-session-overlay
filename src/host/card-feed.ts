import { sessionIdOf, shouldNotifySession } from './notify-events.ts';
import type { HostContext } from './plugin/context.ts';

export type CardFrameKind = 'user' | 'assistant' | 'reasoning' | 'tool' | 'question' | 'approval';
export type CardPhase = 'idle' | 'thinking' | 'working' | 'replying' | 'waiting' | 'done' | 'error';
export type CardFrame = { id: string; kind: CardFrameKind; text: string; ok?: boolean };
export type CardApproval = { id: string; label: string; toolName?: string; callId?: string; reason?: string };
type StreamFrame = { type: string; attemptId: string; chunk?: { type: string; text?: string } };
type SubagentRun = { parentSessionId: string; id: string; runId: string; stopReason?: string };
type SubagentStatus = 'created' | 'running' | 'done' | 'stopped' | 'error';
type SubagentCard = { id: string; label: string; status: SubagentStatus };
type SubmissionState = 'queued' | 'started' | 'discarded';

export type CardSessionInfo = { id: string; phase: CardPhase; updatedAt: number; lastUser: string };

type CardEvent = { type: string; seq?: number; time?: number; data?: Record<string, unknown>; local?: boolean };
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
    try { args = JSON.parse(raw); } catch { return ''; }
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
    try { args = JSON.parse(raw); } catch { return ''; }
  }
  const questions = (args as { questions?: unknown } | undefined)?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return '';
  const first = questions[0] as { question?: unknown; header?: unknown; options?: unknown } | undefined;
  const title =
    typeof first?.question === 'string'
      ? first.question
      : typeof first?.header === 'string'
        ? first.header
        : '';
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

function requestIdOf(message: unknown): string | undefined {
  const source = (message as { source?: { kind?: string; rpcId?: unknown } } | undefined)?.source;
  return source?.kind === 'user' && typeof source.rpcId === 'string' ? source.rpcId : undefined;
}

function reduceEvents(events: readonly CardEvent[]) {
  const frames: CardFrame[] = [];
  const pendingTools = new Map<unknown, CardFrame>();
  let phase: CardPhase = 'idle';
  let lastUser = '';
  let startedAt = 0;
  let turnSeq: number | undefined;
  let finishedAt = 0;
  let finishedTools = 0;
  const approvals = new Map<string, CardApproval>();
  const submissions = new Map<string, SubmissionState>();
  const subagentLabels = new Map<string, string>();
  for (const [index, event] of events.entries()) {
    const data = event.data ?? {};
    const push = (kind: CardFrameKind, value: string): CardFrame => {
      const text = value.trim();
      const frame = {
        id: String(event.seq ?? -index - 1) + ':' + kind,
        kind,
        text: text.length > DISPLAY_LIMIT ? text.slice(0, DISPLAY_LIMIT) + '…' : text,
      };
      if (text) frames.push(frame);
      return frame;
    };
    switch (event.type) {
      case 'turn/start':
        approvals.clear();
        pendingTools.clear();
        startedAt = event.time ?? 0;
        turnSeq = event.seq;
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
        push('user', text);
        if (text) lastUser = text.replace(/\s+/g, ' ').slice(0, 72);
        if (!startedAt || finishedAt) {
          startedAt = event.time ?? 0;
          turnSeq = event.seq;
          finishedAt = 0;
          finishedTools = 0;
        }
        phase = 'thinking';
        break;
      }
      case 'assistant/message':
        push('reasoning', messageText(data.message, 'reasoning'));
        push('assistant', messageText(data.message, 'text'));
        phase = 'working';
        break;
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
          phase = 'waiting';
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
        phase = 'waiting';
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
  return {
    frames: frames.filter((frame) => keepIds.has(frame.id)),
    phase,
    approvals: [...approvals.values()],
    lastUser,
    submissions,
    subagentLabels,
    startedAt,
    turnSeq,
    finishedAt,
    finishedTools,
    activeTool: Array.from(pendingTools.values()).pop()?.text,
  };
}

export function createCardFeed({ ctx, log }: { ctx: HostContext; log: { warn(message: string): void } }) {
  type Card = {
    events: CardEvent[];
    updatedAt: number;
    view: ReturnType<typeof reduceEvents>;
    history?: Promise<void>;
    revision: number;
    stream?: { id: string; text: string };
    discarded: Set<string>;
    subagentRuns: Map<string, { runId: string; status: SubagentStatus; startedAt: number }>;
  };
  const cards = new Map<string, Card>();
  const outcomes = new Map<string, ReturnType<typeof progressOf> & { outcomeId: string }>();
  const waiters = new Set<(dispose?: boolean) => void>();
  let revision = 0;
  let eventCount = 0;
  let lastType: string | null = null;

  function cardOf(id: string): Card {
    const found = cards.get(id);
    if (found) return found;
    const card: Card = {
      events: [],
      updatedAt: 0,
      view: reduceEvents([]),
      revision: 0,
      discarded: new Set(),
      subagentRuns: new Map(),
    };
    cards.set(id, card);
    return card;
  }

  function update(card: Card, events: readonly unknown[]): void {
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
    card.events = [...durable, ...transient].slice(-EVENT_LIMIT);
    card.view = reduceEvents(card.events);
    changed(card);
  }

  function changed(card: Card): void {
    card.revision = ++revision;
    for (const wake of waiters) wake();
  }

  function phaseOf(card: Card): CardPhase {
    if (card.view.approvals.length) return 'waiting';
    if (card.stream) return card.stream.text ? 'replying' : 'thinking';
    return card.view.phase;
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

  function subagentsOf(card: Card): SubagentCard[] {
    const ids = new Set([...card.view.subagentLabels.keys(), ...card.subagentRuns.keys()]);
    return [...ids]
      .reverse()
      .map((id) => ({
        id,
        label: card.view.subagentLabels.get(id) || '任务 ' + id.slice(-6),
        status: card.subagentRuns.get(id)?.status ?? 'created',
      }))
      .sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running'))
      .slice(0, 20);
  }

  function progressOf(sessionId: string, card: Card) {
    const { view } = card;
    const phase = phaseOf(card);
    const activeAgents = Array.from(card.subagentRuns.values()).filter((item) => item.status === 'running');
    const delegated = activeAgents.length > 0 && (phase === 'idle' || phase === 'done');
    return {
      sessionId,
      phase: delegated ? ('working' as const) : phase,
      updatedAt: card.updatedAt,
      startedAt: delegated ? Math.min(...activeAgents.map((item) => item.startedAt)) : view.startedAt,
      finishedAt: delegated ? 0 : view.finishedAt,
      finishedTools: view.finishedTools,
      activeTool: phase === 'working' ? view.activeTool : undefined,
      activeAgents: activeAgents.length,
      lastUser: view.lastUser,
      approvals: view.approvals,
    };
  }

  function progress() {
    return Array.from(cards, ([sessionId, card]) => progressOf(sessionId, card));
  }

  function recordOutcome(sessionId: string, card: Card): void {
    const { phase, finishedAt, startedAt, turnSeq } = card.view;
    if (!finishedAt || !['idle', 'done', 'error'].includes(phase)) return;
    const key = sessionId + ':' + (turnSeq === undefined ? 'time-' + (startedAt || finishedAt) : 'turn-' + turnSeq);
    outcomes.delete(key);
    outcomes.set(key, {
      ...progressOf(sessionId, card),
      outcomeId: key,
      phase,
      startedAt,
      finishedAt,
      activeTool: undefined,
      approvals: [],
    });
    if (outcomes.size > 60) {
      const oldest = outcomes.keys().next().value;
      if (oldest) outcomes.delete(oldest);
    }
  }

  const cardSubmissions = new Set<string>();

  function noteSubmission(requestId: string) {
    cardSubmissions.add(requestId);
    if (cardSubmissions.size > 40) cardSubmissions.delete(cardSubmissions.values().next().value as string);
  }

  function snapshot(sessionId?: string) {
    const sessions = list();
    const id = sessionId ?? sessions[0]?.id ?? null;
    const card = id ? cards.get(id) : undefined;
    return {
      sessionId: id,
      revision: sessionId ? (card?.revision ?? 0) : revision,
      sessions,
      frames: card?.view.frames ?? [],
      phase: card ? phaseOf(card) : 'idle',
      stream: card?.stream ? { ...card.stream } : null,
      approvals: card?.view.approvals ?? [],
      subagents: card ? subagentsOf(card) : [],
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
      if (oldest) card.subagentRuns.delete(oldest[0]);
    }
    changed(card);
  }

  ctx.effect(() => {
    const disposeEvents = ctx.on(
      'session/event',
      (session: unknown, value: unknown) => {
        const id = sessionIdOf(session);
        const event = value as CardEvent | null;
        if (id === 'unknown' || !shouldNotifySession(session) || !event) return;
        eventCount += 1;
        lastType = event.type;
        if (!EVENT_TYPES.has(event.type)) return;
        const message = (event.data as { message?: unknown } | undefined)?.message ?? event.data;
        const local = event.type === 'user/message' && (() => {
          const rid = requestIdOf(message);
          return !!rid && cardSubmissions.has(rid);
        })();
        try {
          const card = cardOf(id);
          card.updatedAt = Date.now();
          if (['assistant/message', 'turn/end', 'agent/error'].includes(event.type)) card.stream = undefined;
          update(card, [{ ...event, local, time: event.time ?? card.updatedAt }]);
          if (event.type === 'turn/end' || event.type === 'agent/error') recordOutcome(id, card);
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
        changed(card);
      },
      { global: true },
    );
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
    progress,
    outcomes: () => Array.from(outcomes.values()),
    revision: () => revision,
    waitForRevision,
    stats: () => ({ events: eventCount, sessions: cards.size, lastType }),
    loadHistory(id: string, load: () => Promise<readonly unknown[]>): Promise<void> {
      const card = cardOf(id);
      card.history ??= load()
        .then((events) => update(card, events))
        .catch((error: unknown) => {
          card.history = undefined;
          throw error;
        });
      return card.history;
    },
    async waitForChange(since: number, timeoutMs: number, sessionId?: string, signal?: AbortSignal) {
      await waitForRevision(since, timeoutMs, sessionId, signal);
      return snapshot(sessionId);
    },
  };
}

export type CardFeed = ReturnType<typeof createCardFeed>;
