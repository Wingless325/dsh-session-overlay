# dsh-session-overlay

[中文](README.md) | [English](README.en.md)

DSH（DeepSeek Harness）的会话浮窗插件：**DSH 主窗口最小化、收进系统托盘或失去焦点时显示进度条，展开后能看到当前会话在做什么（思考、分析、写入、调用、授权、子代理），并直接发消息；窗口可拖动、可缩放，两种形态各自记住尺寸；前台全屏时自动隐藏。**

> 本项目基于 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) 的代码（MIT License）改出来。
> 说直接点：它那套东西对这个项目**基本没用**——精灵动画、宠物菜单、气泡、语音、余额、互动、素材生成，一个都没用上；
> 连“透明窗口 + helper 进程”这层壳，自己从零写也更干净。留着上游代码纯粹是省事。
> 这个 fork 不维护它的任何宠物功能，实际只用到窗口壳和事件管线。

## 打个赌

跟朋友打了个赌：**从 2026-12-02 起一周内到 20 star，他请我吃饭；到不了，我请他。**

- 开始：2026-12-02；截止：**2026-12-09**
- 现在：[![GitHub Repo stars](https://img.shields.io/github/stars/Wingless325/dsh-session-overlay?style=social)](https://github.com/Wingless325/dsh-session-overlay/stargazers)
- 你要是觉得它还有点用，点个 Star 就行——**只要 20 个**，多一个都算我赢。
- 不管赌输赌赢，代码都会继续修；赢了我把那顿饭写进 Release 致谢。

## 截图

| 最小化后的进度条 | 展开面板 |
| --- | --- |
| ![收缩态](docs/images/card-compact.png) | ![展开态](docs/images/card-expanded.png) |

## 现在能做什么

- **主窗口退到后台时的进度条**：主窗口最小化、收进系统托盘或切到其他应用时，默认在**左下角**常驻一条紧凑卡片（处理中 / 秒数 / 当前任务摘要 / 展开 / ×）；右下角留给 `dsh-pet`，两者可同时装、互不遮挡。
- 按快捷键可显示或隐藏浮窗，DSH 主窗口开着时也可以用。默认 **Ctrl+Alt+Shift+D**，可在「设置 → 会话浮窗」修改或禁用。
- **后台提问提醒**：另一会话等你回答时，进度条会显示待回答数量，点开列表可直接回答对应会话。
- **展开面板**（默认约 880×460，最小 620×340，可拖动、可缩放；进度条与展开各自记住自己的尺寸）：
  - 过程帧：`思考 · …`、`分析/回复`、`写入`（写文件动作）、`工具调用 · 工具名 · 调用说明`、`授权请求`、`子代理`；
  - **提问提示**：DSH 用 `ask_user_question` / `request_user_input` 提问时，浮窗会亮出一行带强调色描边的「问 · 问题内容（选项…）」，阶段切成「等待处理」，不用切回主窗口也知道在等什么；
  - 长轮询实时刷新（`/dsh-session-overlay-7340/card-state`，最长挂 15s）；
  - 浮窗显示 DSH 主界面当前会话。用任一窗口切换会话，另一边同步更新。也可在浮窗直接归档会话。展开单个子代理可查看它自己的近期工具调用及结果。
- **聊天和附件**：在浮窗新建会话、发送文字、图片和文件，过去的图片可点开预览。Enter 发送，Shift+Enter 换行。
- **结果未读提醒**：完成或失败后保留提醒。在主窗口查看对应会话，或在浮窗展开并加载对应记录后，会清除该会话的完成未读。 未读状态在重启 DSH 后依然保留。
- **整窗可交互**：拖动标题栏移动、拖窗口边缘缩放；早期版本试过“点击穿透”，但穿透与拖动/缩放冲突（指针移出后收不到事件，尺寸只能动一点），已移除，现在浮窗始终接收鼠标。
- **前台全屏自动隐藏**：检测到前台窗口盖满显示器（游戏 / 视频 / 全屏应用）时浮窗自动隐藏，退出全屏后恢复。
- **处理待办**：在浮窗里回答问题，或对 DSH 当前展示的工具授权选择「允许一次」或「拒绝」。
- **任务与模型**：停止当前会话正在运行的回合，或单独调整当前模型的思考强度。

## 安装

```bash
dsh plugin --profile desktop add dsh-session-overlay
```

装完**完全退出 DSH 再启动**。插件通过 `cordis.patch.yml` 自动挂载，包名与 entry id 均为 `dsh-session-overlay`。

要求：DSH `>=0.2.1-rc.3`（compat 声明覆盖 0.2.1-rc.3 ~ 0.2.3-alpha.3，0.2.3-alpha.3 已实测可加载）、Node `>=22.12`、Windows（helper 依赖 PowerShell 与 Electron）。

## 构建与自检

```bash
pnpm install
npm run bundle        # 产出 lib/index.js（宿主半边 ESM）与 lib/client.js（浏览器半侧 IIFE）
npm run check         # tsdown 与静态检查（scripts/smoke.mjs）
npm pack --dry-run    # 检查发布内容（prepack 会自动 bundle）
```

`lib/` 是产物，不入库。CI 见 [`.github/workflows/check.yml`](.github/workflows/check.yml)：`npm install --ignore-scripts` → `npx tsdown` → `node scripts/smoke.mjs` → `npm pack --dry-run`。

## 目录

| 路径 | 作用 |
| --- | --- |
| `src/host/card-plugin.ts` | 宿主入口：装配 cardFeed / 桌面 helper / HTTP 路由 |
| `src/host/card-feed.ts` | 订阅 `session/event`，折叠成帧与阶段 |
| `src/host/routes/card.ts` | `card-state` / `card-sessions` / `card-history` / `card-send` 等路由 |
| `runtime/electron-helper/card-main.js` | 浮窗进程入口（卡片模式） |
| `runtime/electron-helper/main/card.js` | 窗口创建、拖动、边缘缩放、全屏隐藏、位置与尺寸持久化 |
| `runtime/electron-helper/main/watch-desktop.ps1` | 最小化、托盘隐藏、前台焦点和全屏状态检测（输出 JSON） |
| `runtime/electron-helper/card.html` + `card-*.js/css` | 浮窗页面（直角、深色、无宠物） |
| `cordis.patch.yml` | bundle 挂载声明（entry id = 包名） |
| `scripts/smoke.mjs` | 静态自检（不依赖 Electron / DSH） |

## 已知限制

- 提问和授权与 DSH 主界面的待处理队列同步。同一会话有多条待处理请求时，依次处理。
- 浮窗始终接收鼠标：它覆盖的那块桌面区域点不到下面的窗口（这是移除穿透换来的拖动/缩放可靠性）。
- 全屏判定看“前台窗口是否盖满显示器”，个别无边框最大化窗口可能被当作全屏。
- 可以和上游 `dsh-pet` 共存：bundle entry id、插件名、HTTP 路由前缀、bridge 前缀、helper 的 Electron userData 目录都不同（已逐项核对，零重叠）；浮窗默认落在**左下角**，把右下角留给宠物，两者互不遮挡，位置各自记忆。

## 字体

界面文字使用「上首软糖体」（`runtime/electron-helper/assets/fonts/shangshou-ruantangti.ttf`，随包分发）。字体版权归上首造字所有，本仓库仅将其用于界面显示；如需二次分发或商用，请自行向上首造字确认授权。

## License

MIT。上游版权归 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) 作者所有；本项目仅保留其 MIT 许可与署名。
