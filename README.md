# dsh-session-overlay

DSH（DeepSeek Harness）的会话浮窗插件：**最小化 DSH 后缩成一条进度条，展开后能看到当前会话在做什么（思考、分析、写入、调用、授权、子代理），并直接发消息。**

> 本项目基于 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) 的代码（MIT License）改出来。
> 说直接点：它那套东西对这个项目**基本没用**——精灵动画、宠物菜单、气泡、语音、余额、互动、素材生成，一个都没用上；
> 连“透明窗口 + helper 进程”这层壳，自己从零写也更干净。留着上游代码纯粹是省事。
> 这个 fork 不维护它的任何宠物功能，实际只用到窗口壳和事件管线。

## 现在能做什么

- **最小化后的进度条**：DSH 最小化时，右下角常驻一条紧凑卡片（处理中 / 秒数 / 当前任务摘要 / 展开 / ×）。
- **展开面板**（约 740×500，可拖动、位置与尺寸会记住）：
  - 过程帧：`思考 · …`、`分析/回复`、`写入`（写文件动作）、`工具调用 · 工具名 · 调用说明`、`授权请求`、`子代理`；
  - 长轮询实时刷新（`/dsh-pet-7340/card-state`，最长挂 15s）；
  - **没有会话标签栏**——只显示当前会话的过程。
- **底部输入框**：直接给当前会话发消息（Enter 发送，Shift+Enter 换行）。
- **授权卡**：只做展示（哪个工具、写哪个文件），批准仍需回到 DSH 里点。

## 安装

```bash
dsh plugin --profile desktop add dsh-session-overlay
```

装完**完全退出 DSH 再启动**。插件通过 `cordis.patch.yml` 自动挂载，包名与 entry id 均为 `dsh-session-overlay`。

要求：DSH `>=0.2.1-rc.3`、Node `>=22.12`、Windows（helper 依赖 PowerShell 与 Electron）。

## 构建

```bash
pnpm install
npm run bundle        # 产出 lib/index.js（宿主半边 ESM）与 lib/client.js（浏览器半侧 IIFE）
```

`npm pack` / `npm publish` 会通过 `prepack` 自动构建。`lib/` 是产物，不入库。

## 目录

| 路径 | 作用 |
| --- | --- |
| `src/host/card-plugin.ts` | 宿主入口：装配 cardFeed / 桌面 helper / HTTP 路由 |
| `src/host/card-feed.ts` | 订阅 `session/event`，折叠成帧与阶段 |
| `src/host/routes/card.ts` | `card-state` / `card-sessions` / `card-history` / `card-send` 等路由 |
| `runtime/electron-helper/card-main.js` | 浮窗进程入口（卡片模式） |
| `runtime/electron-helper/main/card.js` | 窗口创建、拖动、位置持久化、紧凑/展开切换 |
| `runtime/electron-helper/card.html` + `card-*.js/css` | 浮窗页面（直角、深色、无宠物） |
| `cordis.patch.yml` | bundle 挂载声明（entry id = 包名） |

## 已知限制

- 只显示当前会话的过程帧；切会话需要回 DSH 里切（本版没有会话栏）。
- 子代理只显示状态行，不展开子代理内部的工具细节。
- 授权卡不能内联批准/拒绝。
- 与上游 `dsh-pet` 不能共存（同一个 entry id 会冲突）。

## License

MIT。上游版权归 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) 作者所有；本项目仅保留其 MIT 许可与署名。
