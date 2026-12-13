import type { IncomingMessage, ServerResponse } from 'node:http';
import { sendJson } from './http.ts';
import type { HostContext } from './plugin/context.ts';

export function isWindowsDesktopHost(runtime = process): boolean {
  // The Desktop launcher spawns its dedicated host using Electron in Node mode and an IPC channel.
  const entry = runtime.argv[1]?.replace(/\\/g, '/').toLowerCase();
  return runtime.platform === 'win32' && Boolean(runtime.versions.electron) && runtime.connected === true &&
    entry?.endsWith('/@deepseek-ai/dsh-desktop-host/lib/index.js') === true;
}

/**
 * 自定义路由的桌面签名门。
 *
 * DSH 0.3 移除了 connection.requestRejection()/authorizeIndex()，并把鉴权交给
 * webServer 路由的 auth 策略（本插件的路由声明为 required，由宿主完成会话校验）。
 * 因此这里只保留插件自己就能验证的「签名桌面请求」条件：
 * 回环地址 + 精确 Host（取自 webServer.getOrigin()，0.2 退回落 port）
 * + 精确 URL + Origin 为 dsh-app://app（或缺失）+ 自定义头 desktop-v1。
 * 浏览器网页既不能伪造 Origin，也不能在跨源请求里带上自定义头。
 */
export function authorizeDesktopRoute(
  ctx: HostContext,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  peer?: unknown,
): boolean {
  const address = req.socket.remoteAddress;
  const local = address === '127.0.0.1' || address === '::ffff:127.0.0.1';
  const expectedHost = resolveExpectedHost(ctx);
  const origin = req.headers.origin;
  const deny = (): boolean => {
    if (!res.headersSent && !res.writableEnded && !res.destroyed) sendJson(res, 404, { ok: false });
    return false;
  };
  if (!local || expectedHost === undefined ||
      req.headers.host !== expectedHost || req.url !== path ||
      (origin !== undefined && origin !== 'dsh-app://app') ||
      req.headers['sec-fetch-site'] === 'cross-site' ||
      req.headers['x-dsh-session-card'] !== 'desktop-v1') {
    return deny();
  }
  // 路由本身以 auth: 'required' 交给宿主完成会话准入；到这里只剩签名桌面请求。
  void peer;
  return true;
}

/**
 * 期望的 Host 头。0.3 用 webServer.getOrigin()（形如 http://127.0.0.1:54321），
 * 0.2 退回 webServer.port。两者都拿不到时返回 undefined（调用方拒绝，避免放行未校验主机）。
 */
function resolveExpectedHost(ctx: HostContext): string | undefined {
  const webServer = ctx.webServer as { getOrigin?: () => unknown; port?: unknown };
  if (typeof webServer.getOrigin === 'function') {
    try {
      const value = webServer.getOrigin();
      if (typeof value === 'string' && value !== '') return new URL(value).host;
    } catch {
      // 落到 port 分支
    }
  }
  const port = webServer.port;
  return Number.isInteger(port) && (port as number) > 0 && (port as number) < 65_536
    ? '127.0.0.1:' + String(port)
    : undefined;
}
