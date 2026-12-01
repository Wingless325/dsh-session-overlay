# 浮窗实现说明（CARD-OVERLAY）

本文件是 [README](README.md) 的技术补充，记录这次改造的入口与实现要点。

## 入口

| 侧 | 文件 | 作用 |
| --- | --- | --- |
| 宿主 | `dsh-pet/src/host/card-plugin.ts` | Cordis 插件入口（name=`pet`），注入 `sessionController`、`webServer`、`workspaceRegistry` |
| 宿主 | `dsh-pet/src/host/card-feed.ts` | 订阅 `session/event`，折叠为帧与阶段，维护多会话快照与长轮询 |
| 宿主 | `dsh-pet/src/host/routes/card.ts` | `card-state` / `card-history` / `card-sessions` / `card-send` / `card-open` |
| 宿主 | `dsh-pet/src/host/card-desktop.ts` | 启动与守护 helper（`helper-process.ts`） |
| 宿主 | `dsh-pet/src/client/card-desktop.ts` | 客户端半侧（随 `dsh.client` 注入会话 UI） |
| Helper | `dsh-pet/runtime/electron-helper/card-main.js` | Electron 主进程入口 |
| Helper | `dsh-pet/runtime/electron-helper/main/card.js` | 窗口：740×500（紧凑 420×94）、透明置顶、位置持久化 |
| Helper | `dsh-pet/runtime/electron-helper/card.html` + `card.css` + `card-renderer.js` | 面板 UI |
| Helper | `dsh-pet/runtime/electron-helper/main/watch-desktop.ps1` | 检测 DSH 主窗口最小化/恢复 |

## 数据流

```
session/event ──> card-feed ──> CardSnapshot ──/card-state(长轮询)──> card-renderer
                                                      ▲
card-send(POST) ──> sessionController.prompt ─────────┘
helper <──stdout 协议── bridge.js <──fetch dsh-pet-bridge://dsh-pet/dsh-pet-7340/*── 渲染端
```

## 构建与安装

```bash
cd dsh-pet
pnpm install
npx tsdown      # 产物 lib/
```

安装：把 `dsh-pet/` 链接到 DSH profile 的 `node_modules/dsh-pet`，在 profile `package.json` 的 `dependencies` 与 `dsh.profile.bundles` 中加入 `dsh-pet`，完全退出 DSH 后重启。

## 与上游的差异

- 删除/停用宠物窗口、宠物菜单、语音、余额、气泡等全部宠物功能；
- helper 改为卡片模式启动（`DSH_PET_CARD=1`），无宠物时不再短路退出；
- 新增 `card-feed`、`card` 路由与面板 UI；
- 发送走 `sessionController.prompt`（上游无此能力），不再使用剪贴板降级；
- 窗口改为透明、直角、置顶的 740×500（紧凑 420×94）。

## 已知限制

- 只消费当前宿主会话事件，跨进程不可用；
- 「允许/拒绝」只负责打开 DSH 对应会话，不代答审批；
- Windows 优先，透明无框窗在异常缩放/多屏下可能需要微调；
- 未发布 npm，需要本地构建。
