'use strict';

const { randomUUID, timingSafeEqual } = require('node:crypto');
const { createServer } = require('node:http');
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 96 * 1024 * 1024;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

function createBridge({ prefix, token }) {
  if (typeof token !== 'string' || !TOKEN.test(token)) throw new Error('Bridge credential is missing');
  const expected = Buffer.from('Bearer ' + token);
  const pending = new Map();
  let callbackUrl = '';

  async function hostRequest(method, url, body, timeoutMs = 45_000) {
    if (!callbackUrl) throw new Error('会话服务正在启动');
    const id = randomUUID();
    const line = prefix + JSON.stringify({ id, method, url, body, cb: callbackUrl }) + '\n';
    if (Buffer.byteLength(line) > MAX_REQUEST_BYTES) throw new Error('请求过大');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('bridge request timeout'));
      }, timeoutMs);
      timer.unref();
      pending.set(id, { resolve, reject, timer });
      process.stdout.write(line, (error) => {
        if (!error || !pending.delete(id)) return;
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  function respond(req, res) {
    if (req.method !== 'POST' || req.url !== '/respond' ||
        req.socket.remoteAddress !== '127.0.0.1' || req.headers.host !== '127.0.0.1:' + req.socket.localPort ||
        req.headers.origin !== undefined || req.headers['content-type'] !== 'application/json') {
      res.writeHead(404, { connection: 'close' }).end();
      return;
    }
    const supplied = Buffer.from(req.headers.authorization || '');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      res.writeHead(401, { connection: 'close' }).end();
      return;
    }
    const chunks = [];
    let size = 0;
    if (Number(req.headers['content-length']) > MAX_RESPONSE_BYTES) {
      res.writeHead(413, { connection: 'close' }).end();
      return;
    }
    req.on('data', (chunk) => {
      // 已经回过 413：后续 chunk 再进 writeHead 会抛 ERR_HTTP_HEADERS_SENT（进程级未捕获异常）。
      if (res.headersSent) return;
      size += chunk.length;
      if (size > MAX_RESPONSE_BYTES) {
        chunks.length = 0;
        req.pause();
        res.writeHead(413, { connection: 'close' }).end();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (res.headersSent) return;
      let response;
      try {
        response = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        res.writeHead(400).end();
        return;
      }
      if (!response || !Number.isInteger(response.status) || response.status < 200 || response.status > 599 ||
          (response.body !== undefined && typeof response.body !== 'string')) {
        res.writeHead(400).end();
        return;
      }
      const request = pending.get(response.id);
      if (!request) {
        res.writeHead(404).end();
        return;
      }
      pending.delete(response.id);
      clearTimeout(request.timer);
      request.resolve(response);
      res.writeHead(204).end();
    });
    req.on('error', () => {
      if (!res.headersSent) res.writeHead(400).end();
    });
  }

  function startCallback() {
    const server = createServer({ requestTimeout: 15_000, headersTimeout: 5000 }, respond);
    server.on('error', () => console.error('[DSH 会话浮窗] 桥接回调服务异常'));
    server.on('close', () => {
      callbackUrl = '';
      for (const request of pending.values()) {
        clearTimeout(request.timer);
        request.reject(new Error('bridge callback closed'));
      }
      pending.clear();
    });
    server.listen(0, '127.0.0.1', () => {
      callbackUrl = 'http://127.0.0.1:' + server.address().port + '/respond';
    });
    return server;
  }

  return { hostRequest, startCallback, callbackUrl: () => callbackUrl };
}

module.exports = { createBridge };
