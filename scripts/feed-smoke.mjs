import assert from 'node:assert/strict';
import { createCardFeed } from '../src/host/card-feed.ts';

const handlers = new Map();
const ctx = {
  on(name, fn) {
    handlers.set(name, fn);
    return () => handlers.delete(name);
  },
  effect(fn) {
    return fn();
  },
  agents: { list: () => [], get: (id) => (id === 's1' ? { status: 'running' } : undefined) },
};
const feed = createCardFeed({ ctx, log: { warn: (message) => console.warn(message) } });
const session = { id: 's1' };
let clock = Date.now();
const emit = (type, data, seq) => handlers.get('session/event')(session, { type, seq, time: ++clock, data });

try {
  emit('turn/start', {}, 1);
  const args = JSON.stringify({ questions: [{ id: 'a', question: '第一问？' }, { id: 'b', question: '第二问？' }] });
  emit('tool/call', { toolCallId: 'q1', name: 'ask_user_question', arguments: args }, 2);
  emit('tool/call', { toolCallId: 'q2', name: 'ask_user_question', arguments: args }, 3);
  let task = feed.progress().find((item) => item.sessionId === 's1');
  assert.equal(task.waitingQuestions, 2);
  assert.deepEqual(task.waitingQuestionCallIds, ['q1', 'q2']);
  assert.equal(task.waitingQuestionCallId, 'q1');

  emit('subagent/catalog', { childId: 'child-abc', label: '查资料的小帮手' }, 4);
  for (let seq = 5; seq < 540; seq += 1) emit('assistant/reasoning', { reasoning: `过程 ${seq}` }, seq);
  const snapshot = feed.snapshot('s1');
  let child = snapshot.subagents.find((item) => item.id === 'child-abc');
  assert.ok(child, '子任务历史卡应仍在列表里');
  assert.equal(child.label, '查资料的小帮手', 'catalog 标签不能被事件裁剪抹掉');
  assert.equal(feed.hasSubagent('s1', 'child-abc'), true);

  const childEvents = [
    { type: 'turn/start', seq: 1000, time: ++clock, data: {} },
    { type: 'tool/call', seq: 1001, time: ++clock, data: { toolCallId: 'c1', name: 'read_file', arguments: '{"path":"a.txt"}' } },
  ];
  await feed.loadSubagentHistory('s1', 'child-abc', async () => childEvents);
  child = feed.snapshot('s1').subagents.find((item) => item.id === 'child-abc');
  assert.equal(child.tools.length, 1, '子任务首次加载应显示工具');
  childEvents.push({ type: 'tool/call', seq: 1002, time: ++clock, data: { toolCallId: 'c2', name: 'grep', arguments: '{"pattern":"x"}' } });
  await feed.loadSubagentHistory('s1', 'child-abc', async () => childEvents);
  child = feed.snapshot('s1').subagents.find((item) => item.id === 'child-abc');
  assert.equal(child.tools.length, 2, '再次展开子任务应看到新增工具，而不是永久命中首次缓存');

  feed.loadHistory('loaded-from-history', [{ type: 'turn/start', seq: 1, time: ++clock, data: {} }]);
  const loaded = feed.list().find((item) => item.id === 'loaded-from-history');
  assert.ok(loaded.updatedAt > 0, '仅从历史加载的会话也要有可参与排序的 updatedAt');
  assert.deepEqual(feed.snapshot(''), feed.snapshot(), '空 session 参数应与未传参数使用同一 revision 视图');
  assert.equal(feed.snapshot('').sessionId, feed.snapshot().sessionId);
  console.log('PASS feed: question ids, durable subagent labels/history, history ordering, empty session revision');
} finally {
  handlers.clear();
}
