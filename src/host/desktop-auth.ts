import type { IncomingMessage, ServerResponse } from 'node:http';
import { sendJson } from './http.ts';
import type { HostContext } from './plugin/context.ts';

export function isWindowsDesktopHost(runtime = process): boolean {
  // The Desktop launcher spawns its dedicated host using Electron in Node mode and an IPC channel.
  const entry = runtime.argv[1]?.replace(/\\/g, '/').toLowerCase();
  return runtime.platform === 'win32' && Boolean(runtime.versions.electron) && runtime.connected === true &&
    entry?.endsWith('/@deepseek-ai/dsh-desktop-host/lib/index.js') === true;
}

export function authorizeDesktopRoute(
  ctx: HostContext,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  peer?: unknown,
): boolean {
  const address = req.socket.remoteAddress;
  const local = address === '127.0.0.1' || address === '::ffff:127.0.0.1';
  const port = ctx.webServer.port;
  const origin = req.headers.origin;
  if (!local || !Number.isInteger(port) || port < 1 || port > 65_535 ||
      req.headers.host !== '127.0.0.1:' + port || req.url !== path ||
      (origin !== undefined && origin !== 'dsh-app://app') ||
      req.headers['x-dsh-session-card'] !== 'desktop-v1') {
    sendJson(res, 404, { ok: false });
    return false;
  }
  // The authenticated WebServer passes a Peer to required routes on 0.2.3-alpha.2 and later.
  if (peer !== undefined && peer !== null) return true;
  // Desktop's native proxy strips Origin and attaches a signed DSH session cookie.
  // authorizeIndex checks that cookie on rc.x, where custom routes have no implicit auth.
  if (typeof ctx.connection?.authorizeIndex !== 'function') {
    sendJson(res, 404, { ok: false });
    return false;
  }
  return ctx.connection.authorizeIndex(req, res) === true;
}
