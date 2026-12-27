// Behavioural smoke for the desktop-sync long poll: drives src/client/card-desktop.ts
// with stubbed DOM/fetch so scrolling, retries and session switches can be observed.
import assert from 'node:assert/strict';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const status = { getSnapshot: () => new Map(), subscribe: () => () => {} };
const docListeners = new Map();
let replyBottom = 900;
const replyRow = {
  dataset: { chatNodeKey: '14:assistant-step0:0', chatTurn: '0' },
  getBoundingClientRect: () => ({ height: 20, bottom: replyBottom }),
};
const turnRow = { dataset: { chatTurn: '0' } };
const scroller = {
  closest(selector) {
    return selector === '[data-conversation-session]' ? { dataset: { conversationSession: 's1' } } : null;
  },
  getClientRects: () => [{}],
  getBoundingClientRect: () => ({ top: 0, bottom: 500 }),
  querySelectorAll(selector) {
    return selector.includes('turn-tail') ? [turnRow] : [replyRow];
  },
};

let plugin;
globalThis.location = { protocol: 'dsh-app:', hostname: 'app' };
globalThis.window = {
  dshDesktop: { protocolVersion: 1 },
  __ModuleLoader__: { load(definition) { plugin = definition.factory(() => ({})); } },
  addEventListener() {},
  removeEventListener() {},
};
globalThis.document = {
  visibilityState: 'visible',
  hasFocus: () => true,
  body: {},
  querySelectorAll: (selector) => (selector.startsWith('[data-conversation-scroll]') ? [scroller] : []),
  addEventListener(type, fn) { docListeners.set(type, fn); },
  removeEventListener(type) { docListeners.delete(type); },
};

const requests = [];
let aborted = 0;
globalThis.fetch = (url, init) => {
  const entry = { url, body: JSON.parse(init.body), signal: init.signal };
  requests.push(entry);
  return new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => {
      aborted += 1;
      reject(new DOMException('aborted', 'AbortError'));
    });
    entry.resolve = () => resolve({ ok: true, json: async () => ({ target: null, command: null }) });
  });
};

const rows = { s1: { id: 's1', retainedBy: { mainView: 1 }, title: '会话A' } };
let listListener;
let cleanup;
let applied = false;
let currentReady = false;
const ctx = {
  sessions: {
    list: {
      getSnapshot: () => ({ byId: rows }),
      subscribe(fn) { listListener = fn; return () => { listListener = undefined; }; },
    },
  },
  uiWorkspace: { openSession() {} },
  uiSession: {},
  get(name) { return currentReady && name === 'uiSession:sessionStatus' ? status : undefined; },
  effect(fn) { cleanup = fn(); },
  inject(names, setup) {
    if (names[0] === 'sessions') {
      setup(ctx);
    } else if (names[0] === 'uiSession:sessionStatus') {
      currentReady = true;
      setup(ctx);
      applied = true;
    }
  },
};

try {
  await import('../src/client/card-desktop.ts');
  plugin.apply(ctx);
  assert.ok(applied, 'navigation effect was installed');
  await wait(10);
  assert.equal(requests.length, 1, 'first heartbeat is in flight');
  assert.equal(requests[0].body.sessionId, 's1');
  assert.deepEqual(requests[0].body.viewedReplies, []);
  assert.ok(requests[0].body.wait > 0, 'sync sends a long-poll wait');
  const first = requests[0];

  // A burst of scroll events that reveal a reply. Without throttling/debouncing
  // this would abort the pending poll and fire a POST per event.
  replyBottom = 100;
  for (let i = 0; i < 20; i += 1) {
    docListeners.get('scroll')?.();
    await wait(25);
  }
  await wait(60);
  assert.equal(aborted, 0, 'scrolling must not abort the in-flight long poll');
  assert.equal(requests.length, 1, 'scrolling must not start extra requests while a poll is pending');
  assert.equal(first.signal.aborted, false);

  first.resolve();
  await wait(15);
  assert.equal(requests.length, 2, 'a completed poll immediately chains the next one');
  assert.equal(requests[1].body.sessionId, 's1');
  assert.deepEqual(requests[1].body.viewedReplies, ['14:assistant-step0:0'], 'chained poll carries the latest visible replies');
  assert.equal(aborted, 0);

  // Switching the active session aborts the pending poll and sends the new one at once.
  rows.s1.retainedBy.mainView = 0;
  rows.s2 = { id: 's2', retainedBy: { mainView: 1 }, title: '会话B' };
  listListener?.();
  await wait(15);
  assert.ok(aborted >= 1, 'a session switch aborts the pending poll');
  assert.equal(requests.length, 3);
  assert.equal(requests[2].body.sessionId, 's2');

  cleanup();
  await wait(20);
  assert.equal(requests[2].signal.aborted, true, 'dispose aborts the pending poll');
  const count = requests.length;
  await wait(1400);
  assert.equal(requests.length, count, 'dispose stops the reschedule loop');
  console.log('PASS desktop sync throttles scrolling, keeps long polls alive and aborts on session switch');
} finally {
  cleanup?.();
  delete globalThis.window;
  delete globalThis.location;
  delete globalThis.document;
  delete globalThis.fetch;
}
