# dsh-session-overlay

[中文](README.md) | [English](README.en.md)

DSH（DeepSeek Harness）的会话浮窗插件：**最小化 DSH、把主窗口收进托盘、或切到别的应用时，都显示一条进度条；展开后能看到当前会话在做什么（思考、分析、写入、调用、审批、提问、子代理），直接发消息、发图片文件、处理授权；窗口可拖动、可缩放，两种形态各自记住尺寸；浮窗可固定在某块屏幕，只有那块屏全屏时才自动隐藏，快捷键随时显隐；还能静音单个会话、管理排队消息、回看更早的记录；可直接粘贴截图或把文件拖进浮窗一起发送。**

**仅支持 Windows 上的 DeepSeek Harness 桌面端。** 首次运行如果本机没有可复用的 Electron，浮窗会下载约 150 MB 的运行时（解压后约 350 MB），原因见[为什么需要 Electron](#为什么需要下载-electron约-150-mb)。

> 窗口与事件代码基于 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)，采用 MIT 许可证。

## 打个赌

跟朋友打了个赌：**从 2026-12-02 起一周内到 20 star，他请我吃饭；到不了，我请他。**

- 开始：2026-12-02；截止：**2026-12-09**
- 现在：[![GitHub Repo stars](https://img.shields.io/github/stars/Wingless325/dsh-session-overlay?style=social)](https://github.com/Wingless325/dsh-session-overlay/stargazers)
- 你要是觉得它还有点用，点个 Star 就行——**只要 20 个**，多一个都算我赢。
- 不管赌输赌赢，代码都会继续修；赢了我把那顿饭写进 Release 致谢。

## 截图

| 最小化后的进度条（工作中） | 空闲待命态（本次重做） | 展开面板 |
| --- | --- | --- |
| ![收缩态](docs/images/card-compact.png) | ![空闲态](docs/images/card-idle.png) | ![展开态](docs/images/card-expanded.png) |

## 现在能做什么

- **主窗口退到后台时的进度条**：最小化或点主窗口的「×」收进系统托盘时，默认在**左下角**常驻一条紧凑卡片，显示处理阶段、用时和任务摘要，也可展开或收起。
- 按快捷键可显示或隐藏浮窗，DSH 主窗口开着时也可以用。默认 **Ctrl+Alt+Shift+D**，可在「设置 → 会话浮窗」修改或禁用。
- **任务提醒**：进度条分别显示后台运行、待处理、完成未读和失败数量。点击数量查看对应列表，待回答的问题可以直接处理。
- **关注后台任务**：在「任务进度」列表里点某个运行中任务的「关注」，小窗会一直显示这个任务的进度；这时可以在 DSH 主界面切去聊别的会话，小窗不会跟着变。任务结束时自动回到跟随当前会话，也可以随时点小窗上的「已关注」取消。
- **Windows 通知**：在「设置 → 会话浮窗 → Windows 通知」里选：关闭 / 仅待授权、待回答和失败 / 仅关注任务（配合上面的「关注」），还可以发一条测试通知。
- **静音会话**：卡片上的「静音 30 分钟」只暂停这个会话的通知，随时可「解除静音」；「静音管理」里能看到所有静音中的会话并逐个解除。
- **排队消息**：展开面板里的「排队消息」列出当前会话还在等待发送的内容，可以逐条移除。
- **加载更早消息**：面板底部「加载更早消息」按游标往前翻历史记录。
  - **展开面板**（重设计的深蓝星图极光界面：玻璃圆角会话标签、右对齐用户气泡、Markdown 标题/代码/表格、折叠过程卡、玻璃输入区与渐变发送按钮；默认约 880×460，最小 620×340，可拖动、可缩放；进度条与展开各自记住自己的尺寸）：
  - 过程帧：`思考 · …`、`分析/回复`、`写入`（写文件动作）、`工具调用 · 工具名 · 调用说明`、`授权请求`、`子代理`；
  - 运行时注入的 `<system-reminder>` 内部提示不会显示成用户气泡；
  - **提问提示**：DSH 用 `ask_user_question` / `request_user_input` 提问时，浮窗会亮出一行带强调色描边的「问 · 问题内容（选项…）」，阶段切成「等待处理」，不用切回主窗口也知道在等什么；
  - 长轮询实时刷新（`/dsh-session-overlay-7340/card-state`，最长挂 15s）；
  - 浮窗显示 DSH 主界面当前会话。用任一窗口切换会话，另一边同步更新。也可在浮窗直接归档会话。小窗会固定显示当前会话里运行中的子代理数量，点击即可展开各子代理状态与工具记录。
- **聊天和附件**：在浮窗新建会话、发送文字和附件。可粘贴截图或从资源管理器拖入文件，发送前可预览或移除。Enter 发送，Shift+Enter 换行。
- **本地与安全**：浮窗只通过 `127.0.0.1` 与本机 DSH 通信，每次启动生成一次性令牌；除 DSH 自身和本机回环外不发起网络请求。
- **结果未读提醒**：完成或失败后保留提醒。在主窗口或展开的浮窗看到对应会话的最新回复后，会清除该会话的完成未读。未读状态在重启 DSH 后依然保留。
- **默认点击穿透、卡片命中才接管**：透明 padding 区域不挡 DSH；指针落到卡片上才接收鼠标，离开立即恢复穿透；拖动标题栏移动、拖窗口边缘缩放用 pointer capture，不会因穿透丢事件。
- **暂停与自动显示**：在「设置 → 会话浮窗」可暂停自动显示 30 分钟或立即恢复。主窗口退到后台时，可选择始终显示、仅任务运行时显示、仅待回答或授权时显示。
- **记住拉取窗口大小**：在「设置 → 会话浮窗」开启后，拖拽调整过的浮窗会记住你最后选择的形态（展开或收缩）与窗口大小；关闭浮窗或重启 DSH 后再打开仍保持原样。关闭该选项时恢复为每次退到后台自动收缩成进度条。
- **记住 DSH 主窗口大小与位置**：Windows 桌面端会自动记住主窗口最后的大小、位置（包括是否最大化），彻底退出 DSH 再启动时自动恢复，不再回到默认的 1280×820。由插件内置的独立窗口守护进程实现，不需要修改 DSH 安装文件或 app.asar。
- **多屏和隐私**：可固定浮窗所在显示器。只有浮窗所在屏幕出现全屏窗口时才自动隐藏。小窗隐私模式显示阶段、用时和数量，展开后可查看会话内容。
- **处理待办**：在浮窗里回答问题，或对 DSH 当前展示的工具授权选择「允许一次」或「拒绝」。
- **任务与模型**：停止当前会话正在运行的回合，或单独调整当前模型的思考强度。


## 为什么需要下载 Electron（约 150 MB）

浮窗是一个独立窗口，必须有它自己的窗口进程。Windows 上能开「透明 + 无边框 + 置顶 + 可拖动缩放」窗口的选型本来就不多：

| 方案 | 运行时体积 | 代价 |
| --- | --- | --- |
| **Electron**（当前） | 压缩包约 150 MB，解压约 350 MB | 透明窗、渲染、DevTools 全套现成 |
| WebView2 + Win32/WPF 壳 | 基本为 0（Win11 自带 Edge 运行时） | 窗口层、透明命中、桥接全部要重写 |
| WPF 纯原生 | 依赖 .NET（Win11 自带） | UI 得用 XAML 重画，不再是 HTML |
| Tauri | 小（复用 WebView2） | 换技术栈（Rust 壳 + WebView 桥） |

这项目从 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) 改来，沿用了它已有的 Electron 透明窗壳、`card.html`/`card.css`/渲染器与桥协议，所以先选 Electron：**用体积换开发速度与渲染一致性**。想把这 350 MB 省掉，正确路线是用 WebView2 重写窗口层，那是一次重构，不是改配置。

而且运行时不一定会下载。启动时按顺序查找：

1. `$DSH_HOME/dsh-session-overlay/electron/win32-x64-<version>/`（本插件自己的缓存）
2. `$DSH_HOME/electron/`（旧版共享缓存）
3. 环境变量 `DSH_PET_ELECTRON_PATH` 指定的可执行文件

找到完整可用的 Electron 就直接复用，只有都没有时才下载 45.5.0。多数从旧版本升级上来的机器会命中第 2 条，实际不产生下载。

## 安装

```bash
dsh plugin --profile desktop add dsh-session-overlay
```

装完**完全退出 DSH 再启动**。插件通过 `cordis.patch.yml` 自动挂载，包名与 entry id 均为 `dsh-session-overlay`。

 0.1.27 支持 Windows 上的 DSH 桌面端，兼容声明覆盖 **DSH `0.3.0-rc.1` ~ `0.3.0-rc.5` 与 `0.4.0-rc.1` / `0.4.0-rc.2`**（以 `package.json` 的 `dsh.compatibility.dshReleases` 为准），且只支持 **DSH `>= 0.3.0-rc.1 < 0.5.0`**。构建与运行需要 Node.js `>= 24.22.3`。DSH 0.4 上状态表改为独立 Cordis 服务，浮窗会在 `apply()` 内延迟注入 `sessions / uiWorkspace / uiSession`，再通过 `inject(['uiSession:sessionStatus'])` 等状态服务激活后挂载；会话历史改用 `sessionController.events()` 读取，展开窗不再卡在“正在读取会话…”。紧凑浮窗和展开面板都已重新设计，并过滤运行时的 system-reminder 内部气泡。

## 0.1.26 变更

- **独立重设计空闲待命态**：没有运行任务的紧凑浮窗不再复用旧的灰色状态条。现在是深蓝星点底 + 极光圆环徽记，标题「待命中」配「空闲」徽章，下面保留动态提示（如“当前会话暂无运行任务”），右侧是玻璃质感的圆角「展开 ↗」按钮和独立关闭键。
- 仅当连接正常、没有待处理请求/关注任务/未读计数时启用空闲态；处理中、等待回答、完成未读、连接中断仍走各自的状态样式。空闲态的呼吸光晕遵循 `prefers-reduced-motion`。
- 同步更新截图（新增 `docs/images/card-idle.png`）与安装说明版本号。

## 0.1.25 变更

- **DSH 0.4.0-rc.1 兼容修复**：去掉客户端模块级 inject，改为 `apply()` 内延迟注入，修复冷启动时模块永远停在 `loading`；`ready.uiSession.sessionStatus` 用 try/catch 探测，0.4 走 `inject(['uiSession:sessionStatus'])` 子作用域取状态表；桌面桥检测不再依赖部分 0.4 构建缺失的 `protocolVersion`。
- **历史读取改用 `events()`**：`SessionController` 移除 `page()` 后，新增 `readSessionPage()` 兼容适配（0.4 走 `events()`，旧宿主回退 `page()`），展开窗历史、子代理、回合结果恢复正常。
- **重设计紧凑浮窗和展开面板**：深蓝极光状态条 + 星图展开窗，玻璃会话标签与工具栏、右对齐用户气泡、Markdown 标题/代码/表格、折叠过程卡、玻璃输入区和渐变按钮；过滤 `<system-reminder>` 内部气泡。
- `npm run check` 全部通过；已用 `npm pack --dry-run` 验证 0.1.25 发布内容。

## 0.1.23 变更

- 多问题并发等待时进度快照携带全部 `waitingQuestionCallIds`，通知按问题逐个提醒/去重，回答一个不会让其他问题被当作已处理。
- 静音期间不写入提醒去重表，解除静音后下一轮补发；关注的任务短暂不在 agents 列表时有 15 秒宽限，不再反复提醒；任务重连不会拿旧 startedAt 误匹配新 run。
- 子代理 label 持久化，不受事件窗口裁剪影响；子任务历史不再只缓存首页，已结束任务即使被 60 条上限移出列表也能展开。
- 桌面已读只对解析出 `nativeReplyKey` 的回复去重，解析不到的最多重试 3 次（指数退避），修复未读永远清不掉。
- `loadHistory` 更新 `updatedAt`；`readResult` 翻页上限提高到 200；`snapshot('')` 与 `waitForRevision` 的全局 revision 语义一致。
- 新增 `scripts/feed-smoke.mjs`，扩充通知与回归测试；`npm run check` 全绿。

## 0.1.22 变更

- 兼容 DSH `0.3.0-rc.5`（`dshReleases` 增加 rc.5），并核对本插件依赖的路由/工作区/会话列表契约未变。
- 修复模型列表读取：改用 `modelController.catalog()`（旧宿主回退 `sessionController.modelCatalog()`），路由改走注入的 `models.catalog()`。
- Helper 连续崩溃熔断后不再永久失联：`onCircuitOpen` 通知插件，清空旧引用并冷却 30 秒，下个认证心跳重建 Helper。
- 修复 Electron 不完整缓存反复累积 `.incomplete-*`、日志截断与 dispose 的竞态、绝对路径调用 PowerShell、显示器变化后保存钳制位置、任务列表展开时边缘缩放抢点击、折叠动画里的过程行被当成已读、快捷设置非 2xx 与字段缺失的处理；补齐审批类型字段。
- 新增 `scripts/regression-smoke.mjs` 回归测试（模型目录、熔断回调、缓存替换、日志截断与源码守卫）。

## 0.1.21 变更

- 修复 0.1.20 的回归：长轮询请求遇到非 2xx、网络异常或 25 秒超时时会结束同步；以前由于 `lastSent` 未变，1.2 秒调度里的普通 `sync()` 直接返回，浮窗就一直卡在「主界面正在重连」。现在失败后下一拍会强制重试，成功后恢复正常的立即续发。
- 修复 `openSession()` 抛异常时跳转目标不重试的问题（同样转成重试标记）。
- 兼容 DSH `0.3.0-rc.4`（`dshReleases` 增加 `0.3.0-rc.4: compatible`）；对照 rc.4 实际契约核对 `webServer.getOrigin()`、路由 `auth: 'required'`、`uiWorkspace.openSession()` 与会话列表 `retainedBy` 字段，未变。
- 移除宿主 `inject` 中已无用的 `connection`。
- 优化：滚动会话时不再为每条 `scroll` 事件重算可见回复并 abort 在飞的长轮询——`publish` 合并到单个微任务、滚动测量节流到每 200ms 一次；同一会话仅 `viewedReplies` 变化时等待当前响应再续发，只有强制唤醒（焦点/可见性/授权状态变化）或切换会话才立即打断长轮询。长轮询挂起期间 1.2s 定时器不再重复计算可见会话。

## 0.1.20 变更

- 修复浮窗在 DSH 主窗口最小化/被遮挡时显示「主界面正在重连」、切换会话和授权按钮失效：桌面同步改为 12 秒长轮询（带 25 秒超时与主动 abort），隐藏时不再依赖会被节流的 1.2 秒 setInterval，交互状态/新授权在长轮询挂起期间也能立即送达。
- 修复浮窗进度刷新偶发 `bridge request timeout`：helper 的 `card-progress` / `card-activity` 超时从 11 秒调为 30 秒，匹配宿主最长 8 秒等待 + 20 秒 AbortSignal。
- 兼容声明加入 `0.3.0-rc.2`、`0.3.0-rc.3`；`bridge-smoke` 新增桌面长轮询用例（挂起保持已连接、navigate 立即唤醒返回目标）。

## 0.1.18 变更

- 恢复默认整窗点击穿透：透明 padding 不再挡 DSH 的点击，指针落到卡片 `[data-hit]` 区域才接管，离开立即恢复。
- 穿透用 `setIgnoreMouseEvents(true, { forward: true })`，悬停命中与离开恢复不再失灵（之前 `pointerdown` 的 `preventDefault` 会吞掉 `mouseleave`）。
- 插件加载时打印启动日志（dsh 0.3 / Node 版本），便于确认插件是否被加载。

## 0.1.17 变更

- 兼容声明收口：`dshReleases` 只保留 `0.3.0-rc.1`，`engines.dsh` 改为 `>=0.3.0-rc.1`，`engines.node` 对齐到 `>=24.22.3`；peer 依赖保留宽范围以免 `npm ci` 在 registry 缺 0.3 peer 包时失败。
- 删除 0.2 的 `webServer.port` 回落：Host 校验只认 `webServer.getOrigin()`，宿主没提供就拒绝请求，不再猜端口放行。
- 自检同步：`bridge-smoke` 增加「getOrigin 缺失一律 404」的断言。

## 0.1.16 变更

- 适配 DSH 0.3：0.3 删除了 `ctx.connection.requestRejection()` / `authorizeIndex()`，路由鉴权改由宿主按 `auth: 'required'` 完成。
- Host 校验改用 `webServer.getOrigin()`；0.2 没有 `getOrigin` 时回落到 `webServer.port`；两者都缺失时拒绝，而不是跳过校验。
- 桌面签名门保持不变：回环地址 + 精确 Host + 精确 URL + `Origin` 缺失或 `dsh-app://app` + `X-DSH-Session-Card: desktop-v1`。
- 拒绝路径只在响应未发送时写 404，避免二次 `writeHead`。

完整清单见 [CHANGELOG.md](CHANGELOG.md)。

## 安全模型

### 防的是什么

浮窗需要让桌面端读取会话、发送消息、处理授权，因此有两个自定义 HTTP 路由（`…/desktop-sync`、`…/shortcut-settings`）。
要防的是**浏览器里的网页**（含恶意广告、被注入的页面）在用户不知情时通过 `http://127.0.0.1:<port>` 调用这些路由，读取会话内容或替你发消息。

### 四层收口

1. **宿主准入（DSH 0.3）**：两条路由都以 `auth: 'required'` 注册，宿主先完成会话准入，未通过者到不了处理器。
2. **桌面签名门**：来源必须是 `127.0.0.1`、`Host` 精确等于 `webServer.getOrigin()` 的 host、URL 精确匹配、`Origin` 缺失或 `dsh-app://app`、`sec-fetch-site` 不是 `cross-site`，并带 `X-DSH-Session-Card: desktop-v1`。
3. **拒绝即 404**：签名门不通过时直接 404，且写响应前检查 `headersSent` / `writableEnded`，不会二次写头。
4. **宿主版本下限**：0.1.18 起只接受提供 `webServer.getOrigin()` 的宿主（即 DSH `>= 0.3.0-rc.1`）；拿不到 `getOrigin` 直接拒绝，不再回落到 0.2 的 `webServer.port`。

### 不防什么

- 同一台机器、同一用户下已经能运行任意代码的进程（它能直接读 DSH 数据目录，绕过任何 HTTP 层防护）。
- 用户主动在 DSH 里授权过的行为。

### 版本对照

| DSH 版本 | 用哪个版本 | 说明 |
| --- | --- | --- |
| `0.3.0-rc.1` ~ `0.3.0-rc.5` | **0.1.24** | 只走路由 `auth` + 自身签名门，无 0.2 回落 |
| `0.4.0-rc.1` | **0.1.26** | 适配独立 `uiSession:sessionStatus` 服务与 `events()` 会话历史；重设计紧凑浮窗、空闲待命态与展开窗；移除 Electron 43 无边框窗口的系统白边 |
| `0.4.0-rc.2` | **0.1.27** | 补齐兼容声明；在 0.4.0-rc.2 上实测宿主加载、主窗口同步与 helper 启动正常，`npm run check` 全绿 |
| `0.2.2-rc.5` ~ `0.2.3-alpha.3` | 0.1.15（冻结） | 旧宿主走 `requestRejection`，不再更新 |

## 构建与自检

```bash
npm ci --ignore-scripts
npm run bundle        # 产出 lib/index.js（宿主半边 ESM）与 lib/client.js（浏览器半侧 IIFE）
npm run check         # tsdown 与静态检查（scripts/smoke.mjs）
npm pack --dry-run    # 检查发布内容（prepack 会自动 bundle）
```

`lib/` 是产物，不入库。CI 见 [`.github/workflows/check.yml`](.github/workflows/check.yml)：`npm ci --ignore-scripts` → `npm run check` → `npm pack --dry-run`。

## 目录

| 路径 | 作用 |
| --- | --- |
| `src/host/card-plugin.ts` | 宿主入口：装配 cardFeed / 桌面 helper / HTTP 路由 |
| `src/host/card-feed.ts` | 订阅 `session/event`，折叠成帧与阶段 |
| `src/host/routes/card.ts` | `card-state` / `card-sessions` / `card-history` / `card-send` 等路由 |
| `runtime/electron-helper/card-main.js` | 浮窗进程入口（卡片模式） |
| `runtime/electron-helper/main/card.js` | 窗口创建、拖动、边缘缩放、全屏隐藏、位置与尺寸持久化 |
| `runtime/electron-helper/main/watch-desktop.ps1` | 最小化、托盘隐藏和全屏状态检测（输出 JSON） |
| `runtime/electron-helper/card.html` + `card-*.js/css` | 浮窗页面（直角、深色） |
| `cordis.patch.yml` | bundle 挂载声明（entry id = 包名） |
| `scripts/smoke.mjs` | 静态自检（不依赖 Electron / DSH） |

## 已知限制

- 提问和授权与 DSH 主界面的待处理队列同步。同一会话有多条待处理请求时，依次处理。
- 浮窗默认点击穿透，只有指针落在卡片区域时才接管鼠标；卡片之外的透明区域可以点到下面的窗口。
- 全屏判定看“前台窗口是否盖满显示器”，个别无边框最大化窗口可能被当作全屏。
- 仅支持 Windows 桌面端；新下载的 Electron 运行时压缩包约 150 MB（解压后约 350 MB），装在 `$DSH_HOME/dsh-session-overlay/electron`，已有完整运行时可以继续复用。

## License

MIT。上游版权归 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) 作者所有；本项目仅保留其 MIT 许可与署名。
