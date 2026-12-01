import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { createCardDesktop } from './card-desktop.ts';
import { createCardFeed } from './card-feed.ts';
import { handleCardRoutes, type SessionController } from './routes/card.ts';

function setup() {
  const listeners = new Map<string, (...args: never[]) => void>();
  const host = {
    effect: (run: () => () => void) => run(),
    on: (type: string, callback: (...args: never[]) => void) => {
      listeners.set(type, callback);
      return () => listeners.delete(type);
    },
  };
  const feed = createCardFeed({ ctx: host, log: console });
  const session = { id: 'session-one' };
  const durable = (type: string, seq: number, data: unknown, target = session) =>
    listeners.get('session/event')?.(...([target, { type, seq, data }] as never[]));
  const stream = (frame: unknown) =>
    listeners.get('agent/assistant-stream')?.(...([{ agent: { session }, frame }] as never[]));
  const run = (type: string, payload: unknown) => listeners.get(type)?.(...([payload] as never[]));
  return { feed, session, durable, stream, run };
}

test('浮窗折叠已安装 DSH 的真实用户消息、排队、回复和并行授权事件', async () => {
  const { feed, session, durable, stream } = setup();
  const message = { source: { kind: 'user', rpcId: 'request-one' }, content: [{ type: 'text', text: '继续这条会话' }] };
  durable('agent/inbox/spliced', 2, { inserted: [message] });
  assert.deepEqual(feed.snapshot(session.id).submissions, [['request-one', 'queued']]);
  durable('turn/start', 3, {});
  durable('user/message', 4, message);
  assert.deepEqual(feed.snapshot(session.id).submissions, [['request-one', 'started']]);
  assert.equal(feed.snapshot(session.id).frames[0]?.text, '继续这条会话');

  const { revision } = feed.snapshot(session.id);
  const waiting = feed.waitForChange(revision, 2000, session.id);
  stream({ type: 'start', attemptId: 'reply-one' });
  assert.equal((await waiting).phase, 'thinking');
  stream({ type: 'chunk', attemptId: 'reply-one', chunk: { type: 'text-delta', text: '第一' } });
  stream({ type: 'chunk', attemptId: 'reply-one', chunk: { type: 'text-delta', text: '段' } });
  assert.equal(feed.snapshot(session.id).stream?.text, '第一段');
  assert.equal(feed.progress()[0].phase, 'replying');
  durable('assistant/message', 5, { message: { content: [{ type: 'text', text: '第一段' }] } });
  stream({ type: 'end', attemptId: 'reply-one' });
  assert.equal(feed.snapshot(session.id).stream, null);
  assert.equal(feed.snapshot(session.id).frames.filter((frame) => frame.kind === 'assistant').length, 1);

  durable('approval/asked', 6, { id: 'approval-a', callId: 'tool-a', toolName: 'read', reason: '读取文件' });
  durable('approval/asked', 7, { id: 'approval-b', callId: 'tool-b', toolName: 'write' });
  durable('approval/decided', 8, { id: 'approval-a', outcome: 'rejected' });
  assert.deepEqual(
    feed.snapshot(session.id).approvals.map((item) => item.callId),
    ['tool-b'],
  );
  assert.equal(feed.snapshot(session.id).phase, 'waiting');
});

test('桌面同步优先使用主窗口当前会话，并把授权定位到同一会话的工具调用', async (t) => {
  let handler: Parameters<typeof createServer>[0];
  const desktop = createCardDesktop({
    effect: (run: () => () => void) => run(),
    webServer: {
      register: (route: { handler: typeof handler }) => {
        handler = route.handler;
        return () => {};
      },
    },
  });
  const server = createServer(handler!);
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  function post(body: object, trusted: boolean) {
    return fetch(base + '/dsh-pet-7340/desktop-sync', {
      method: 'POST',
      headers: trusted ? { 'x-dsh-session-card': 'desktop-v1' } : {},
      body: JSON.stringify(body),
    });
  }
  assert.equal((await post({ sessionId: 'session-untrusted' }, false)).status, 404);
  assert.equal((await post({ sessionId: 'session-one' }, true)).status, 200);

  const { feed, durable } = setup();
  const controller: SessionController = {
    list: async () => ({
      items: [
        { sessionId: 'session-running', updatedAt: 30, running: true, blank: false },
        { sessionId: 'session-one', updatedAt: 0, running: false, blank: true },
      ],
    }),
    page: async () => ({ records: [] }),
    prompt: async (request) => {
      assert.equal(request.sessionId, 'session-one');
      assert.equal(request.mode, 'queue');
      return { accepted: true as const };
    },
  };
  const workspace = { archivedSessionIds: ['session-running'] };
  const route = (rest: string, body?: object) =>
    handleCardRoutes(
      { cardFeed: feed, desktop, controller, workspace },
      {
        rest,
        method: body ? 'POST' : 'GET',
        url: new URL(base + '/' + rest),
        body: JSON.stringify(body),
      },
    );
  const list = await route('card-sessions');
  assert.ok(list?.kind === 'json');
  const result = list.obj as { currentSessionId: string; sessions: { id: string }[] };
  assert.equal(result.currentSessionId, 'session-one');
  assert.deepEqual(
    result.sessions.map((session) => session.id),
    ['session-one'],
  );
  const blockedSend = await route('card-send', { text: '不应提交', sessionId: 'session-running' });
  assert.ok(blockedSend?.kind === 'json');
  assert.equal((blockedSend.obj as { ok: boolean }).ok, false);

  const send = await route('card-send', { text: '继续', sessionId: 'session-one' });
  assert.ok(send?.kind === 'json');
  assert.deepEqual(send.obj, { ok: true });

  durable('approval/asked', 3, { id: 'approval-one', callId: 'tool-one', toolName: 'read' });
  durable('approval/asked', 4, { id: 'approval-two', callId: 'tool-two', toolName: 'read' });
  assert.deepEqual(
    feed.progress()[0].approvals.map((item) => item.id),
    ['approval-one', 'approval-two'],
  );
  for (const [approvalId, callId] of [
    ['approval-one', 'tool-one'],
    ['approval-two', 'tool-two'],
  ]) {
    await route('card-open', { sessionId: 'session-one', approvalId });
    const navigation = await (await post({ sessionId: 'session-running' }, true)).json();
    assert.equal(navigation.target.sessionId, 'session-one');
    assert.equal(navigation.target.callId, callId);
    assert.equal(navigation.target.approvalMatch, true);
    assert.equal(
      (await (await post({ sessionId: 'session-one', ack: navigation.target.id }, true)).json()).target,
      null,
    );
  }
  durable('approval/decided', 5, { id: 'approval-one', outcome: 'allowed-once' });
  const alreadyHandled = await route('card-open', { sessionId: 'session-one', approvalId: 'approval-one' });
  assert.ok(alreadyHandled?.kind === 'json');
  assert.equal((alreadyHandled.obj as { ok: boolean }).ok, false);
  assert.deepEqual(
    feed.progress()[0].approvals.map((item) => item.id),
    ['approval-two'],
  );
  durable('approval/asked', 6, { id: 'ambiguous-one', toolName: 'read', reason: '相同请求' });
  durable('approval/asked', 7, { id: 'ambiguous-two', toolName: 'read', reason: '相同请求' });
  await route('card-open', { sessionId: 'session-one', approvalId: 'ambiguous-two' });
  const ambiguous = await (await post({ sessionId: 'session-one' }, true)).json();
  assert.equal(ambiguous.target.approvalMatch, false);
  assert.equal(ambiguous.target.sessionId, 'session-one');
  workspace.archivedSessionIds.push('session-one');
  const archivedList = await route('card-sessions');
  assert.ok(archivedList?.kind === 'json');
  assert.deepEqual(archivedList.obj, { currentSessionId: null, connected: true, sessions: [] });
  workspace.archivedSessionIds = [];
  const restored = await route('card-sessions');
  assert.ok(restored?.kind === 'json');
  const restoredSessions = (restored.obj as { sessions: { id: string }[] }).sessions;
  assert.deepEqual(
    restoredSessions.map((session) => session.id),
    ['session-one', 'session-running'],
  );
});

test('子代理以父会话分组，并保留最近一次运行的状态', () => {
  const { feed, session, durable, run } = setup();
  durable('subagent/catalog', 1, { childId: 'child-one', label: '复核构建说明' });
  assert.equal(feed.snapshot(session.id).subagents[0].status, 'created');
  const first = { parentSessionId: session.id, id: 'child-one', runId: 'run-one' };
  run('subagent/start', first);
  assert.deepEqual(feed.snapshot(session.id).subagents, [
    { id: 'child-one', label: '复核构建说明', status: 'running' },
  ]);
  const latest = { ...first, runId: 'run-two' };
  run('subagent/start', latest);
  run('subagent/end', { ...first, stopReason: 'completed' });
  assert.equal(feed.snapshot(session.id).subagents[0].status, 'running');
  run('subagent/end', { ...latest, stopReason: 'completed' });
  assert.equal(feed.snapshot(session.id).subagents[0].status, 'done');
  assert.deepEqual(feed.snapshot('unrelated').subagents, []);
});

test('紧凑浮窗优先展示等待授权的活动会话，并过滤归档项目', async () => {
  const { feed, session, durable } = setup();
  const other = { id: 'session-two' };
  durable('turn/start', 1, {});
  durable('tool/call', 2, { name: 'file_read', callId: 'tool-a' });
  durable('turn/start', 1, {}, other);
  durable('approval/asked', 2, { id: 'notice-a', toolName: 'terminal' }, other);
  const workspace = { archivedSessionIds: [] as string[] };
  const readProgress = () =>
    handleCardRoutes(
      { cardFeed: feed, workspace },
      {
        rest: 'card-progress',
        method: 'GET',
        url: new URL('http://localhost/card-progress'),
      },
    );
  const first = await readProgress();
  assert.ok(first?.kind === 'json');
  const waiting = first.obj as { task: { sessionId: string; phase: string; startedAt: number }; otherActive: number };
  assert.equal(waiting.task.sessionId, other.id);
  assert.equal(waiting.task.phase, 'waiting');
  assert.ok(waiting.task.startedAt > 0);
  assert.equal(waiting.otherActive, 1);

  workspace.archivedSessionIds.push(other.id);
  const second = await readProgress();
  assert.ok(second?.kind === 'json');
  const working = second.obj as { task: { sessionId: string; activeTool?: string }; otherActive: number };
  assert.equal(working.task.sessionId, session.id);
  assert.ok(working.task.activeTool);
  assert.equal(working.otherActive, 0);

  durable('tool/result', 3, { message: { toolCallId: 'tool-a' } });
  durable('turn/end', 4, { reason: { kind: 'completed' } });
  const completion = feed.progress().find((task) => task.sessionId === session.id);
  assert.equal(completion?.finishedTools, 1);
  assert.equal(completion?.activeTool, undefined);
  assert.ok(completion && completion.finishedAt >= completion.startedAt);
});

test('并行任务失败后仍可查看，即使另一个任务在跑或失败会话重开了一轮', async () => {
  const { feed, session, durable } = setup();
  const other = { id: 'session-background' };
  durable('turn/start', 1, {});
  durable('turn/start', 5, {}, other);
  durable('turn/end', 6, { reason: { kind: 'error' } }, other);
  durable('turn/start', 7, {}, other);
  const read = async () => {
    const result = await handleCardRoutes(
      { cardFeed: feed },
      { rest: 'card-progress', method: 'GET', url: new URL('http://localhost/card-progress') },
    );
    assert.ok(result?.kind === 'json');
    return result.obj as { tasks: { sessionId: string }[]; failures: { sessionId: string; outcomeId: string }[] };
  };
  const first = await read();
  assert.deepEqual(new Set(first.tasks.map((task) => task.sessionId)), new Set([session.id, other.id]));
  assert.equal(first.failures.length, 1);
  assert.equal(first.failures[0].sessionId, other.id);
  durable('turn/end', 8, { reason: { kind: 'error' } }, other);
  const second = await read();
  assert.equal(second.failures.length, 2);
  assert.notEqual(second.failures[0].outcomeId, second.failures[1].outcomeId);
});
