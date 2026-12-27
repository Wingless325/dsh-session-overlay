import { createCardDesktop } from './card-desktop.ts';
import { createCardFeed, type CardEvent } from './card-feed.ts';
import { createCardShortcut } from './card-shortcut.ts';
import { ROUTE_SEGMENT } from '../shared/constants.ts';
import { isWindowsDesktopHost } from './desktop-auth.ts';
import {
  HelperProcess,
  resolveElectronPath,
  ensureElectronDownload,
  defaultHelperMain,
  dshHomeDir,
} from './helper-process.ts';
import { toBridgeResponse } from './plugin/desktop/bridge-response.ts';
import { handleCardRoutes, readSessionPage } from './routes/card.ts';
import { createFileLogger } from './log-file.ts';
import { join } from 'node:path';
import type { HostContext } from './plugin/context.ts';
import type { CardModels } from './routes/card-model.ts';

export const name = 'card-overlay';
export const inject = ['sessionController', 'webServer', 'workspaceRegistry', 'agents', 'agentDefaultModel'];

export function apply(ctx: HostContext): void {
  if (!isWindowsDesktopHost()) return;
  const log = createFileLogger({ file: join(dshHomeDir(), 'dsh-session-overlay', 'card.log'), base: ctx.logger });
  log.info('[DSH 会话浮窗] 插件已加载（dsh 0.3 / Node ' + process.versions.node + '）');
  const cardFeed = createCardFeed({
    ctx,
    log,
    outcomePath: join(dshHomeDir(), 'dsh-session-overlay', 'unread-results.json'),
  });
  const controller = ctx.sessionController;
  const modelController = ctx.get('modelController');
  const models: CardModels = {
    controller,
    // DSH 0.3.0-rc.5 的模型目录在 modelController.catalog()；旧宿主的 sessionController 才有 modelCatalog()。
    catalog: () => typeof modelController?.catalog === 'function' ? modelController.catalog() : controller.modelCatalog(),
    defaultSelection: () => ctx.agentDefaultModel.currentSelection(),
    liveSelection: (id) => ctx.agents.get(id)?.model.current(),
  };
  const workspace = ctx.workspaceRegistry;
  const media = {
    fileUploads: ctx.get('fileUploads'),
    liveAgent: (id: string) => ctx.agents.get(id),
    fs: ctx.get('fs'),
    maxImageBytes: ctx.get('attachments')?.imageLimits?.maxImageBytes,
  };
  const desktop = createCardDesktop(ctx, log, (sessionId, keys) => {
    if (workspace.archivedSessionIds.includes(sessionId)) return;
    void cardFeed.readDesktopReplies(sessionId, keys, async ({ maxMessages = 50, ...cursor }) => {
      const page = await readSessionPage(controller, { address: { kind: 'session', sessionId }, maxMessages, ...cursor }, AbortSignal.timeout(3500));
      return { events: page.records.map((record: { event: CardEvent }) => record.event), hasMore: page.hasMore };
    });
  });
  ctx.effect(() => desktop.onSelectionChange(cardFeed.invalidate), 'DSH 浮窗会话选择同步');
  const cardShortcut = createCardShortcut(ctx);
  let helper: HelperProcess | undefined;
  let disposed = false;

  ctx.effect(() => {
    let starting = false;
    let retryAt = 0;
    const start = async () => {
      const electronPath = resolveElectronPath() ?? (await ensureElectronDownload({ logger: log }));
      if (disposed || !electronPath) return;
      let nextHelper: HelperProcess | undefined;
      nextHelper = new HelperProcess(
        {
          electronPath,
          helperPath: defaultHelperMain,
          env: { DSH_CARD_DESKTOP_PID: String(process.ppid) },
          // 熔断后旧的 HelperProcess 永远不会自己重启；释放引用并留出冷却，下个认证心跳重新建一个。
          onCircuitOpen: () => {
            if (helper !== nextHelper) return;
            helper = undefined;
            retryAt = Date.now() + 30_000;
            log.warn('[DSH 会话浮窗] Helper 连续崩溃已熔断，30 秒后随认证心跳重新拉起');
          },
          bridgeHandler: async (request) => {
            const url = new URL(request.url ?? '/', 'http://localhost');
            if (url.pathname === ROUTE_SEGMENT + '/card-shortcut-sync' && request.method === 'POST') {
              const obj = await cardShortcut.sync(request.body);
              return toBridgeResponse(request.id, { kind: 'json', status: 200, obj });
            }
            if (url.pathname.startsWith(ROUTE_SEGMENT + '/')) {
              const result = await handleCardRoutes(
                { cardFeed, controller, desktop, workspace, models, media },
                {
                  rest: url.pathname.slice(ROUTE_SEGMENT.length + 1),
                  url,
                  method: request.method ?? 'GET',
                  body: request.body,
                },
              );
              if (result) return toBridgeResponse(request.id, result);
            }
            return toBridgeResponse(request.id, { kind: 'text', status: 404, body: 'Unknown card route' });
          },
        },
        log,
      );
      nextHelper.start();
      helper = nextHelper;
      log.info('[DSH 会话浮窗] Helper 已启动');
    };
    const unsubscribe = desktop.onAuthenticatedHeartbeat(() => {
      if (disposed || helper || starting || Date.now() < retryAt) return;
      starting = true;
      void start()
        .catch((error: unknown) => log.warn('[DSH 会话浮窗] 启动失败：' + String(error)))
        .finally(() => {
          starting = false;
          if (!helper) retryAt = Date.now() + 30_000;
        });
    });
    return () => {
      unsubscribe();
      disposed = true;
      helper?.stop('plugin-disposed');
      log.dispose();
    };
  }, 'DSH 会话浮窗');
}
