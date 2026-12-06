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
const context = {
  effect(setup) { disposers.push(setup()); },
  webServer: {
    port: 54321,
    register(route) {
      assert.equal(route.auth, 'required');
      routes.set(route.path, route.handler);
      return () => routes.delete(route.path);
    },
  },
  connection: {
    authorizeIndex(req, res) {
      if (req.headers.cookie === 'fixture-session=verified') return true;
      res.writeHead(401).end();
      return false;
    },
  },
};
const selection = createCardDesktop(context);
createCardShortcut(context);
const unsubscribeHeartbeat = selection.onAuthenticatedHeartbeat(() => heartbeats.push(selection.selection().currentSessionId));

async function desktopRequest(path, { method = 'GET', headers = {}, body, address = '127.0.0.1', admittedPeer } = {}) {
  const { Readable } = await import('node:stream');
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, {
    method,
    url: path,
    headers: { host: '127.0.0.1:54321', 'x-dsh-session-card': 'desktop-v1', ...headers },
    socket: { remoteAddress: address },
  });
  let status;
  const res = {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(value) {
      // 路由不得在 authorizeIndex 已写 401 之后再写一次 404：Node 会抛 ERR_STREAM_WRITE_AFTER_END。
      if (this.headersSent) throw new Error('double writeHead');
      this.headersSent = true;
      status = value;
      return this;
    },
    end() { this.writableEnded = true; },
  };
  await routes.get(path)(req, res, admittedPeer);
  return status;
}

try {
  assert.equal(await desktopRequest(sync, { method: 'POST', body: { sessionId: 'untouched' } }), 401);
  assert.equal(await desktopRequest(shortcuts), 401);
  assert.equal(await desktopRequest(shortcuts, { headers: { origin: 'dsh-app://app' } }), 401);
  const verified = { cookie: 'fixture-session=verified' };
  assert.equal(await desktopRequest(shortcuts, { headers: { ...verified, host: 'invalid.test:54321' } }), 404);
  assert.equal(await desktopRequest(shortcuts, { headers: { ...verified, origin: 'https://invalid.test' } }), 404);
  assert.equal(await desktopRequest(shortcuts, { headers: verified, address: '192.0.2.1' }), 404);
  assert.equal(selection.selection().connected, false);
  assert.deepEqual(heartbeats, []);
  assert.equal(await desktopRequest(sync, { method: 'POST', headers: verified, body: { sessionId: 'selected' } }), 200);
  assert.equal(selection.selection().currentSessionId, 'selected');
  assert.equal(await desktopRequest(shortcuts, { headers: verified }), 200);
  assert.equal(await desktopRequest(sync, { method: 'POST', headers: verified, body: { sessionId: 'selected' } }), 200);
  assert.deepEqual(heartbeats, ['selected', 'selected']);

  context.connection = {};
  const admittedPeer = { id: 'desktop-client' };
  assert.equal(await desktopRequest(shortcuts), 404);
  assert.equal(await desktopRequest(shortcuts, { admittedPeer, headers: { host: 'localhost:54321' } }), 404);
  assert.equal(await desktopRequest(shortcuts, { admittedPeer }), 200);
  assert.equal(await desktopRequest(sync, { method: 'POST', body: { sessionId: 'ignored' } }), 404);
  assert.equal(await desktopRequest(sync, { method: 'POST', admittedPeer, body: { sessionId: 'new-host' } }), 200);
  assert.equal(selection.selection().currentSessionId, 'new-host');
  assert.deepEqual(heartbeats, ['selected', 'selected', 'new-host']);
  console.log('PASS rc.x cookie and alpha.x WebServer peer both authenticate without bypassing the loopback Host fence');

  // 0.2.3 起宿主提供 requestRejection：被拒的请求只对「签名桌面请求」放行，其余一律 404。
  let rejection;  // undefined = 宿主放行
  context.connection = {
    requestRejection() { return rejection; },
    authorizeIndex(req, res) {
      if (req.headers.cookie === 'fixture-session=verified') return true;
      res.writeHead(401).end();
      return false;
    },
  };
  rejection = { status: 403, message: 'origin fence' };
  assert.equal(await desktopRequest(shortcuts, { headers: verified }), 404);
  assert.equal(await desktopRequest(shortcuts, { headers: { ...verified, origin: 'dsh-app://app' } }), 200);
  assert.equal(await desktopRequest(shortcuts, { headers: { ...verified, origin: 'dsh-app://app' }, admittedPeer: { id: 'p' } }), 200);
  // 没有签名 cookie 时 authorizeIndex 会写 401；此时 deny() 不能再写 404（否则 ERR_STREAM_WRITE_AFTER_END）。
  assert.equal(await desktopRequest(shortcuts, { headers: { origin: 'dsh-app://app' } }), 401);
  assert.equal(await desktopRequest(shortcuts, { headers: { ...verified, origin: 'https://evil.test' } }), 404);
  assert.equal(await desktopRequest(shortcuts, { headers: { ...verified, origin: 'dsh-app://app' }, address: '192.0.2.1' }), 404);
  assert.equal(await desktopRequest(sync, { method: 'POST', headers: { ...verified, origin: 'dsh-app://app' }, body: { sessionId: 'hook' } }), 200);
  rejection = undefined;
  assert.equal(await desktopRequest(shortcuts, { headers: verified }), 200);
  assert.equal(await desktopRequest(shortcuts, { headers: { ...verified, 'sec-fetch-site': 'cross-site' } }), 404);
  console.log('PASS requestRejection gate keeps the signed desktop call and never bypasses the loopback Host fence');
  context.connection.requestRejection = () => { throw new Error('fence crashed'); };
  assert.equal(await desktopRequest(shortcuts, { headers: { ...verified, origin: 'dsh-app://app' } }), 404);
  context.connection.authorizeIndex = () => { throw new Error('cookie store crashed'); };
  assert.equal(await desktopRequest(shortcuts, { headers: { ...verified, origin: 'dsh-app://app' } }), 404);
  console.log('PASS a crashing admission hook fails closed and never double-writes the response');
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
