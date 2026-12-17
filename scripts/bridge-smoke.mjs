import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { createBridge } from '../runtime/electron-helper/main/bridge.js';
import { createCardDesktop } from '../src/host/card-desktop.ts';
import { createCardShortcut } from '../src/host/card-shortcut.ts';
import { isWindowsDesktopHost } from '../src/host/desktop-auth.ts';
import { bridgeCallback, MAX_BRIDGE_RESPONSE_BYTES } from '../src/host/helper/bridge.ts';
import { ROUTE_SEGMENT } from '../src/shared/constants.ts';

const desktop = {
  platform: 'win32',
  versions: { electron: '45.5.0' },
  connected: true,
  argv: ['DeepSeek Harness.exe', 'C:\\DSH\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\index.js'],
};
assert.equal(isWindowsDesktopHost(desktop), true);
assert.equal(isWindowsDesktopHost({ ...desktop, argv: ['node.exe', 'C:\\DSH\\dsh-cli.js', 'web'] }), false);
assert.equal(isWindowsDesktopHost({ ...desktop, connected: false }), false);
assert.equal(isWindowsDesktopHost({ ...desktop, platform: 'linux' }), false);
console.log('PASS Windows Desktop host detection excludes dsh web');

const sync = ROUTE_SEGMENT + '/desktop-sync';
const shortcuts = ROUTE_SEGMENT + '/shortcut-settings';
const routes = new Map();
const heartbeats = [];
const disposers = [];
const webOrigin = 'http://127.0.0.1:54321';
const webServer = {
  getOrigin() { return webOrigin; },
  register(route) {
    assert.equal(route.auth, 'required');
    routes.set(route.path, route.handler);
    return () => routes.delete(route.path);
  },
};
const context = {
  effect(setup) { disposers.push(setup()); },
  webServer,
  connection: {},
};
const selection = createCardDesktop(context);
createCardShortcut(context);
const unsubscribeHeartbeat = selection.onAuthenticatedHeartbeat(() => heartbeats.push(selection.selection().currentSessionId));

async function desktopRequest(path, { method = 'GET', headers = {}, body, address = '127.0.0.1', url = path } = {}) {
  const { Readable } = await import('node:stream');
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, {
    method,
    url,
    headers: { host: '127.0.0.1:54321', 'x-dsh-session-card': 'desktop-v1', ...headers },
    socket: { remoteAddress: address },
  });
  let status;
  const res = {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(value) {
      // 任何路径都不得二次 writeHead：Node 会抛 ERR_STREAM_WRITE_AFTER_END。
      if (this.headersSent) throw new Error('double writeHead');
      this.headersSent = true;
      status = value;
      return this;
    },
    end() { this.writableEnded = true; },
  };
  await routes.get(path)(req, res);
  return status;
}

try {
  // 0.3：路由由宿主完成 auth 准入，插件只验证「签名桌面请求」。
  assert.equal(await desktopRequest(sync, { method: 'POST', body: { sessionId: 'selected' } }), 200);
  assert.equal(selection.selection().currentSessionId, 'selected');
  assert.equal(selection.selection().connected, true);
  assert.equal(await desktopRequest(shortcuts), 200);
  assert.equal(await desktopRequest(shortcuts, { headers: { origin: 'dsh-app://app' } }), 200);
  assert.equal(await desktopRequest(sync, { method: 'POST', body: { sessionId: 'selected' } }), 200);
  assert.deepEqual(heartbeats, ['selected', 'selected']);
  console.log('PASS signed desktop requests reach both routes once the host admits the session');

  // 签名条件缺失时一律 404，且绝不二次写响应头。
  assert.equal(await desktopRequest(shortcuts, { headers: { 'x-dsh-session-card': 'web-v1' } }), 404);
  assert.equal(await desktopRequest(shortcuts, { headers: { host: 'localhost:54321' } }), 404);
  assert.equal(await desktopRequest(shortcuts, { headers: { host: '127.0.0.1:54322' } }), 404);
  assert.equal(await desktopRequest(shortcuts, { headers: { origin: 'https://evil.test' } }), 404);
  assert.equal(await desktopRequest(shortcuts, { headers: { 'sec-fetch-site': 'cross-site' } }), 404);
  assert.equal(await desktopRequest(shortcuts, { address: '192.0.2.1' }), 404);
  assert.equal(await desktopRequest(sync, { url: sync + '?x=1' }), 404);
  assert.deepEqual(heartbeats, ['selected', 'selected']);
  console.log('PASS a missing desktop signature fails closed without double-writing');

  // 长轮询：挂起期间保持已连接，命令/跳转到达时立即返回。
  {
    const { Readable } = await import('node:stream');
    const req = Readable.from([Buffer.from(JSON.stringify({ sessionId: 'selected', wait: 4000 }))]);
    Object.assign(req, {
      method: 'POST',
      url: sync,
      headers: { host: '127.0.0.1:54321', 'x-dsh-session-card': 'desktop-v1' },
      socket: { remoteAddress: '127.0.0.1' },
    });
    let status;
    let payload = '';
    const res = {
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      writeHead(value) {
        if (this.headersSent) throw new Error('double writeHead');
        this.headersSent = true;
        status = value;
        return this;
      },
      end(chunk) { this.writableEnded = true; payload = String(chunk ?? ''); },
      once() {},
      off() {},
    };
    const startedAt = Date.now();
    const pending = routes.get(sync)(req, res);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(selection.selection().connected, true);
    const navigated = selection.navigate({ sessionId: 'jump' });
    await pending;
    assert.equal(status, 200);
    assert.ok(Date.now() - startedAt < 2000, 'long-poll wakes on navigate');
    const body = JSON.parse(payload);
    assert.equal(body.target.sessionId, 'jump');
    assert.equal(body.target.id, navigated.id);
    assert.equal(await desktopRequest(sync, { method: 'POST', body: { sessionId: 'selected', ack: navigated.id } }), 200);
    assert.equal(await desktopRequest(sync, { method: 'POST', body: { sessionId: 'selected' } }), 200);
    console.log('PASS desktop long-poll keeps the connection alive and wakes for navigation');
  }

  // 0.1.17 起只认 0.3 的 getOrigin：缺失即拒绝（不再猜 0.2 的 port）。
  context.webServer = { port: 54321, register: webServer.register };
  assert.equal(await desktopRequest(shortcuts), 404);
  context.webServer = { register: webServer.register };
  assert.equal(await desktopRequest(shortcuts), 404);
  console.log('PASS host verification requires getOrigin and rejects when it is missing');
} finally {
  unsubscribeHeartbeat();
  for (const dispose of disposers.reverse()) dispose();
}

const token = randomBytes(32).toString('base64url');
const prefix = 'dsh-session-overlay-bridge:';
assert.throws(() => createBridge({ prefix }), /credential/i);
const bridge = createBridge({ prefix, token });
const server = bridge.startCallback();
await once(server, 'listening');

const original = process.stdout.write;
const lines = [];
process.stdout.write = function (chunk, callback, ...args) {
  if (typeof chunk !== 'string' || !chunk.startsWith(prefix)) return original.call(this, chunk, callback, ...args);
  lines.push(JSON.parse(chunk.slice(prefix.length)));
  callback?.();
  return true;
};

function callback(headers, body) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(bridge.callbackUrl(), { method: 'POST', headers, signal: AbortSignal.timeout(3000) }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.end(body);
  });
}

try {
  const url = bridge.callbackUrl();
  assert.equal(bridgeCallback(url), url);
  for (const invalid of [url.replace('127.0.0.1', 'localhost'), url.replace('http:', 'https:'), url + '?extra=1',
    url.replace('/respond', '/other'), url + '\n', 'http://127.0.0.1:22/respond']) assert.equal(bridgeCallback(invalid), undefined);

  const request = bridge.hostRequest('GET', '/card-progress', undefined, 5000);
  const next = bridge.hostRequest('GET', '/card-state', undefined, 5000);
  const [one, two] = lines;
  assert.match(one.id, /^[0-9a-f-]{36}$/);
  assert.notEqual(one.id, two.id);
  assert.equal(one.cb, url);
  assert.equal(JSON.stringify(lines).includes(token), false);

  const json = { 'content-type': 'application/json' };
  const headers = { ...json, authorization: 'Bearer ' + token };
  const payload = JSON.stringify({ id: one.id, status: 200, body: 'result' });
  assert.equal(await callback(json, payload), 401);
  assert.equal(await callback({ ...json, authorization: 'Bearer invalid' }, payload), 401);
  assert.equal(await callback({ ...headers, origin: 'https://invalid.test' }, payload), 404);
  assert.equal(await callback({ ...headers, 'content-length': MAX_BRIDGE_RESPONSE_BYTES + 1 }), 413);
  assert.equal(await callback(headers, '{'), 400);
  assert.equal(await callback(headers, payload), 204);
  assert.equal((await request).body, 'result');
  assert.equal(await callback(headers, payload), 404);
  assert.equal(await callback(headers, JSON.stringify({ id: two.id, status: 200, body: 'next' })), 204);
  assert.equal((await next).body, 'next');
  console.log('PASS bridge authenticates bounded responses and consumes each random request ID once');
} finally {
  process.stdout.write = original;
  server.close();
  await once(server, 'close');
}
