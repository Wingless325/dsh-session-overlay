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
 * DSH 0.2.3 起，自定义路由不再享有隐含鉴权：宿主提供 connection.requestRejection()
 * （Host 围栏 + Origin 围栏 + 浏览器会话 cookie），本插件用它做第一道门。
 *
 * 桌面端渲染进程从 `dsh-app://app` 页面发起 fetch（Origin 与 Host 不同源），宿主的
 * Origin 围栏会拒绝这类请求。为保证浮窗继续可用，围栏拒绝时保留一条「签名桌面请求」
 * 兜底：Origin 必须是 dsh-app://app、带本插件自定义头、且通过宿主 authorizeIndex()
 * 的签名 cookie 校验。浏览器网页既不能伪造 Origin，也拿不到 DSH 的签名 cookie。
 *
 * 0.2.3 之前没有该服务的版本，退回原有的双因素检查：
 * 回环地址 + 精确 Host + 自定义头 + 签名 cookie。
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
  const port = ctx.webServer.port;
  const origin = req.headers.origin;
  const deny = (): boolean => {
    // authorizeIndex 可能已经写过 401；避免二次 writeHead 抛 ERR_STREAM_WRITE_AFTER_END。
    if (!res.headersSent && !res.writableEnded && !res.destroyed) sendJson(res, 404, { ok: false });
    return false;
  };
  if (!local || !Number.isInteger(port) || port < 1 || port > 65_535 ||
      req.headers.host !== '127.0.0.1:' + port || req.url !== path ||
      (origin !== undefined && origin !== 'dsh-app://app') ||
      req.headers['sec-fetch-site'] === 'cross-site' ||
      req.headers['x-dsh-session-card'] !== 'desktop-v1') {
    return deny();
  }

  // 宿主准入围栏（0.2.3+）：拒绝说明 Host/Origin/cookie 至少一项不合规。
  let rejection: unknown;
  let fenceCrashed = false;
  if (typeof ctx.connection?.requestRejection === 'function') {
    try {
      rejection = ctx.connection.requestRejection(req);
    } catch {
      // 围栏自身抛异常时不走签名兜底，直接拒绝：宁可 404，也不让坏掉的围栏变成放行。
      fenceCrashed = true;
    }
  }
  if (fenceCrashed) return deny();
  if (rejection !== undefined && rejection !== null) {
    // 桌面渲染进程的 dsh-app://app 请求会被 Origin 围栏拦下，仅对「签名桌面请求」放行。
    let signedDesktopRequest = false;
    if (origin === 'dsh-app://app' && typeof ctx.connection?.authorizeIndex === 'function') {
      try {
        signedDesktopRequest = ctx.connection.authorizeIndex(req, res) === true;
      } catch {
        signedDesktopRequest = false;
      }
    }
    return signedDesktopRequest ? true : deny();
  }

  // 围栏放行：宿主已完成 Host / Origin / cookie 校验，本插件自身的回环、Host、Origin、
  // 自定义头检查也已通过，无需再调 authorizeIndex 复核（rc.x 上信号可能不存在，重复校验会把
  // 合法请求误判成 404）。
  if (typeof ctx.connection?.requestRejection === 'function') return true;
  // 0.2.2 及更早没有 requestRejection：退回原有的双因素检查（Peer 或 authorizeIndex 签名）。
  // The authenticated WebServer passes a Peer to required routes on 0.2.3-alpha.2 and later.
  if (peer !== undefined && peer !== null) return true;
  // Desktop's native proxy strips Origin and attaches a signed DSH session cookie.
  // authorizeIndex checks that cookie on rc.x, where custom routes have no implicit auth.
  if (typeof ctx.connection?.authorizeIndex !== 'function') return deny();
  try {
    return ctx.connection.authorizeIndex(req, res) === true;
  } catch {
    return deny();
  }
}
