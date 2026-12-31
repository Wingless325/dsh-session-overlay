# 更新记录

## 0.1.29 (2026-12-31)

### 浮窗底部残影与「回到最新」

- 把「回到最新」从独立的网格行移入底栏状态区，去掉它和消息区之间的空带；滚离底部时由透明的胶囊按钮直接贴在底栏左侧，不再遮住半截消息卡片。
- 展开态底部增加 34px 渐隐遮罩并给消息列表多留 44px 底部空间，继续向下浏览时边缘平滑淡出，不再出现被截断的残留行。
- 去掉输入框原生拖拽角（`resize: none`），避免和窗口缩放手柄混淆。

### 右下角缩放手柄与向外拖动修复

- 展开态右下角新增可见的小三角缩放柄（24×24 命中区，悬停/缩放中高亮）；按住可直接调整大小，同时仍保留边缘缩放。
- 缩放改由主进程每 16ms 读取全局光标驱动：即使指针向外拖动越过旧窗口边界、渲染端暂时收不到 pointermove，窗口也会继续跟着光标放大，不再「向外拉就停住」或松手后继续跟着走。
- 缩放期间临时锁定交互穿透状态，避免指针掠过旧边界时窗口切回点击穿透导致收不到松手事件。
- 松开后强制落盘展开态尺寸/位置，关闭重开或收起再展开都会恢复上次大小（实测调整到 1178×760 后重启 helper 仍保持）。

## 0.1.28 (2026-12-31)

### 记住 DSH 主窗口大小与位置

- 新增独立的 Windows 窗口记忆守护进程（`runtime/window-memory/dsh-window-memory.exe`）：持续读取 DSH 主窗口的普通大小与位置（区分最大化状态，忽略最小化/隐藏时的异常坐标），保存到 `%APPDATA%\dsh-window-memory\window.json`。
- DSH 启动时宿主插件自动拉起守护进程；发现主窗口后恢复上次大小/位置，并在恢复到可见时补上最大化状态。进程退出后守护进程随之结束，不常驻后台。
- 原有浮窗「记住拉取窗口大小」保持：展开/收起形态与各自尺寸继续按选项记忆。
- 验证：普通窗口保存 → 重置为默认 1280×820 → 由插件重新拉起守护进程后自动恢复到保存尺寸；多屏越界/低于最小尺寸会回退到安全位置。

### 设置页「浮窗显示」重新设计

- 「设置 → 会话浮窗」整体改版：状态条与五组卡片（显示与位置 / 小窗与记忆 / Windows 通知 / 唤回快捷键），信息层级更清晰。
- 原生复选框与按钮统一为与 DSH 深色风格一致的开关、圆角按钮、下拉框和快捷键键帽，并补齐悬停、按下、焦点与禁用状态；窄屏下自动改为纵向堆叠。
- 保留全部原有选项、保存/录制快捷键逻辑与接口；已在 DSH 桌面端实际打开验证，并实测切换「记住拉取窗口大小」开关正常。

## 0.1.27 (2026-12-30)

### 兼容 DSH 0.4.0-rc.2

- 在 `dsh.compatibility.dshReleases` 中声明 `0.4.0-rc.2` 兼容；运行时代码沿用 0.1.26，无需重写。对照 0.4.0-rc.2 升级说明，未列出影响本插件的宿主接口变更；实际启动 DSH 0.4.0-rc.2 后确认宿主插件加载、主窗口同步连接、helper 启动均正常。
- 回归套件在 0.4.0-rc.2 环境重跑通过：`npm run check` 全绿。

## 0.1.26 (2026-12-28)

### 重做空闲待命态，不再是旧版「就绪」灰条

- 当紧凑浮窗处于无任务、已连接且没有待处理请求/未读计数时，启用独立的空闲视觉：深蓝星点背景 + 极光圆环「待命」徽记、标题「待命中」与「空闲」徽章、保留动态提示行（如“当前会话暂无运行任务”），右侧改为玻璃质感圆角「展开 ↗」按钮与独立关闭键。
- 空闲状态通过 `data-idle` 精确标记；处理中、等待回答、已停止、完成未读、离线重连等状态仍沿用各自样式，不改变原有行为。
- 新增 `docs/images/card-idle.png` 并更新中英文 README 截图；空闲态呼吸光晕遵循 `prefers-reduced-motion`。

## 0.1.25 (2026-12-28)

### 适配 DSH 0.4.0-rc.1 运行态，重设计紧凑浮窗与展开窗

- **修复展开窗卡在“正在读取会话…”**：DSH 0.4 的 `SessionController` 移除了 `page()`，改用 `events()`（返回 `{ cursor, records: [{ type: 'event', event }], hasMore }`）。新增 `readSessionPage()` 统一封装：优先调用 `events()`，旧宿主回退 `page()`；修复历史消息、子代理、回合结果与桌面回复读取。
- **修复 DSH 0.4 冷启动不激活**：去掉客户端模块级 `inject`（`dsh.client.inject` 声明保留用于旧版加载顺序），改为 `apply()` 内部延迟 `ctx.inject(['sessions', 'uiWorkspace', 'uiSession'])`；避免 0.4 冷启动时 entry 永远停在 `loading`，同时兼容 DSH 0.3 的注入模型。
- **修复 DSH 0.4 状态表注入**：`uiSession:sessionStatus` 是独立 Cordis 服务，未在本 fiber 的 inject 列表里读取会抛 `cannot get property "uiSession:sessionStatus" without inject`。现在先尝试读取旧字段 `ready.uiSession.sessionStatus`（0.3 直接使用；0.4 的命名空间代理会抛错，用 try/catch 兜住），没有则等待 `ready.inject(['uiSession:sessionStatus'])` 的子作用域，再在子作用域里取状态表；紧凑卡片与展开窗恢复同步。桌面桥检测只要求 `window.dshDesktop` 存在，不再依赖部分 0.4 构建缺失的 `protocolVersion` 字段。
- **重新设计紧凑浮窗**：深蓝极光渐变底、按阶段变化的状态色与发光圆点、带分隔线的任务区、圆角「展开」按钮、胶囊式未读/失败计数，信息层级更清楚。
- **重新设计展开面板**：深蓝星图极光背景与点阵纹理、玻璃圆角会话标签、圆形新建与胶囊工具按钮、右对齐用户气泡、Markdown 标题/代码/表格样式、折叠过程卡、玻璃输入区与渐变发送按钮；展开窗默认尺寸约 880×460、可拖动可缩放，宽度低于 760px 自动适配。只显示真实用户消息，过滤运行时注入的 `<system-reminder>` 内部提示气泡。
- `npm run check` 全量通过（55 项回归 + 桌面/同步/通知/附件/桥接测试）；真实 DSH 0.4.0-rc.1 运行态下确认同步连接、helper 启动、紧凑浮窗、展开后历史读取与新版展开面板渲染。

## 0.1.24 (2026-12-27)

### 适配 DSH 0.4.0-rc.1，修复浮窗白边

- 兼容声明加入 **DSH `0.4.0-rc.1`**；`engines.dsh` 与相关 peer 依赖范围扩展到 `<0.5.0-0`。对照 0.4.0-rc.1 实际运行时核对：`webServer.getOrigin()`、路由 `auth: 'required'`、`uiWorkspace.openSession()`、`sessions.list`、`uiSession:sessionStatus` 服务与 `pendingInteractions` 契约均保持兼容。
- **修复 DSH 0.4 状态服务未就绪时浮窗不启动**：旧代码用 `ctx.get('uiSession.sessionStatus', false)` 作为「是否已就绪」的判断；Cordis 4.3 的 `strict=false` 会返回尚未激活的 provider，导致插件跳过 `inject()` 并永久绑定到未就绪的状态表。现在 DSH 0.3 仍直接读取 `ctx.uiSession.sessionStatus`，0.4 则统一等待 `ctx.inject(['uiSession:sessionStatus'])` 激活后再挂载导航/同步。
- **修复 Electron 43 无边框窗口的白边**：给浮窗显式设置 `thickFrame: false` 与 `roundedCorners: false`，去掉 Windows 11 加在可缩放无边框窗口上的系统白边；自定义拖拽/缩放不变。`clearNativeWindowBorder()` 改到 `ready-to-show` 时再执行，避免窗口初始化期间 DWM 属性被重置。
- 更新源码守卫与桌面冒烟测试：断言不使用非严格 `get(..., false)` 探测状态服务、浮窗禁用原生 thick frame 与圆角。

## 0.1.23 (2026-12-24)

### 修复待处理问题、子任务历史与未读状态的并发边界

- 多个 `ask_user_question` 同时等待时，进度快照带上全部 `waitingQuestionCallIds`（不只是第一个 call id），通知 helper 也按每个 call id 分别提醒和去重，回答一个不会被当成全部已处理。
- 静音会话不再吞掉提醒：未真正排队发送的通知不写入提醒去重表，解除静音后下一轮轮询会补上；关注的任务短暂从 agents 列表消失有 15 秒宽限，不会每拍重复提醒；重连时已结束的 run 不会因为旧的 startedAt 误匹配新 run。
- 子代理 label 存到持久会话状态里，不再随 500 条事件窗口裁剪丢失；子任务历史不再只缓存第一次的首页，每次加载都取最新的；展开入口也不受已结束任务被 60 条上限移出内存列表影响。
- 桌面已读判定只把解析出 `nativeReplyKey` 的回复放进去重集；暂时解析不到的回复最多重试 3 次（指数退避），修复未读红点永远清不掉。
- `loadHistory` 加载历史消息后刷新会话的 `updatedAt`；`readResult` 的翻页上限从 10 提高到 200；`snapshot('')` 与 `waitForRevision` 一致按全局 revision 处理。
- 新增 `scripts/feed-smoke.mjs`，并扩展 `notification-smoke.mjs` 与 `regression-smoke.mjs`（多问题通知/静音后补发、子代理标签与历史、未解析回复重试、历史排序、回归测试根路径相对化）。`npm run check` 全绿。

## 0.1.22 (2026-12-23)

### 适配 DSH 0.3.0-rc.5，并修复审计发现的一批可靠性问题

- 兼容声明加入 DSH `0.3.0-rc.5`（`dsh.compatibility.dshReleases` 现为 rc.1~rc.5）；对照实际运行时核对，本插件依赖的 `webServer.getOrigin()`、路由 `auth: 'required'`、`uiWorkspace.openSession()` 与会话列表字段未变。
- **修复模型列表为空/读不到**：rc.5 的模型目录由 `modelController.catalog()` 提供，旧代码却调用 `sessionController.modelCatalog()`。路由改由注入的 `models.catalog()` 读取；`card-plugin.ts` 优先使用 `ctx.get('modelController')`，旧宿主仍回退到原方法。
- **Helper 熔断后可恢复**：`HelperProcess` 新增 `onCircuitOpen` 回调；连续崩溃触发熔断时通知插件，插件释放引用、冷却 30 秒，下一个认证心跳重新拉起 Helper，避免熔断后浮窗永久失联。
- 修复 Electron 缓存修复流程每次重试都遗留一个 `.incomplete-*` 目录：替换不完整缓存时直接删除旧目标，出错清理仍由 staging 的 finally 负责。
- 修复日志异步截断的竞态：`stat` 之后同步读取并覆写，避免 `dispose()` 的同步补写落在旧快照之后却被覆盖；大小上限仍生效。
- 去除 Windows 边框时用绝对路径调用系统 PowerShell（`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`），不依赖 PATH。
- 显示器工作区变化导致窗口被钳制后保存新位置，下次启动不再跳回旧尺寸/旧位置。
- 任务列表展开时禁用边缘缩放/拖动，避免缩放手势和列表点击互抢。
- 聊天折叠动画中的助手过程行（`data-chat-motion="collapse"`）不再被当作已读回复；快捷设置轮询把非 2xx 视为失败，并容忍只返回部分字段的兼容应答。
- 审批类型补齐宿主可能附带的元数据字段；新增 `scripts/regression-smoke.mjs`（模型目录、熔断回调、缓存清理、日志截断与源码守卫），`npm run check` 全绿。

## 0.1.21 (2026-12-18)

### 修复：长轮询失败后不再重试；兼容 DSH 0.3.0-rc.4

- 修复 0.1.20 引入的回归：一次桌面同步长轮询返回非 2xx、网络异常或 25 秒超时后，`lastSent` 仍等于当前会话签名，1.2 秒调度里的普通 `sync()` 会直接返回，浮窗停在「主界面正在重连」。现在失败会记下 `retrying`，下一拍调度强制发起新的长轮询；成功一次即清除。
- 修复 `uiWorkspace.openSession()` 抛异常时跳转目标留在 pending 却不重试的问题：同样标记重试，下一拍重新取回目标。
- 兼容声明加入 `0.3.0-rc.4`：核对 0.3.0-rc.4 宿主 `webServer.getOrigin()` / 路由 `auth: 'required'` / `uiWorkspace.openSession()` / 会话列表行（`retainedBy`）契约未变，升级指南无影响本插件的破坏性条目。
- 清理：宿主插件 `inject` 移除已不再使用的 `connection`（0.3 起桌面鉴权不走 `ctx.connection`）。
- 性能：滚动防抖与长轮询稳定化——`publish` 合并为单个微任务，`scroll` 事件节流为每 200ms 测量一次可见回复；长轮询在飞时，同一会话仅 `viewedReplies` 变化不再 abort 请求，等当前响应后由链式 `sync` 续发；只有强制唤醒（focus/blur/visibilitychange/授权状态变化）或切换会话才立即打断。长轮询挂起期间 1.2s 定时器跳过重复的 `activeSession()` 计算。新增 `scripts/sync-smoke.mjs` 行为冒烟测试（stub DOM/fetch 验证滚动不打断长轮询、响应后续发、切会话立即 abort、dispose 停止循环），已接入 `npm test`。

## 0.1.20 (2026-12-17)

### 修复：主窗口隐藏时浮窗掉线、进度刷新超时；兼容 DSH 0.3.0-rc.3

- 桌面同步改为长轮询：客户端发 `wait: 12_000`，宿主最长挂 `MAX_SYNC_WAIT = 25_000`；挂起期间计为已连接（`activePolls > 0`），不再依赖隐藏窗口时被 Chromium 节流到 60 秒的 1.2s 心跳。`navigate()` / `decide()` 会立刻唤醒等待中的同步请求；客户端在交互状态变化（`sessionStatus`）或会话目标变化时主动 abort 当前长轮询并重发，新的授权/提问不再等 12 秒。
- 宿主接受同步请求后先更新 `connected` / `lastPoll` / `activePolls` 并立即通知一次 `desktopHeartbeats`，再进入等待；请求结束在 `finally` 里递减 `activePolls`、刷新 `lastPoll` 并安排 `expireHeartbeat`。
- helper（`runtime/electron-helper/card-main.js`）的 `card-progress` / `card-activity` 超时从 11 秒提高到 30 秒，匹配宿主的 8 秒等待与 20 秒 `AbortSignal`，消除 `bridge request timeout`。
- `package.json`：`dsh.compatibility.dshReleases` 加入 `0.3.0-rc.2`、`0.3.0-rc.3`；`package-lock.json` 同步 0.1.20。
- `scripts/bridge-smoke.mjs` 新增桌面长轮询用例：等待期间 `connected === true`，`navigate()` 立即唤醒并返回目标，ack 可清理 pending。
- README 中英双语更新 0.1.20 变更、版本对照与已知限制（默认点击穿透、命中卡片才接管鼠标）。

## 0.1.19 (2026-12-13)

### 文档同步

- README 兼容说明与版本表更新到 0.1.18/0.1.18 变更记录（无代码改动）。

## 0.1.18 (2026-12-13)

### 修复透明浮窗吃鼠标、悬停失灵

- 恢复默认整窗点击穿透，透明 padding 区域不再挡住 DSH 窗口；指针落在卡片 `[data-hit]` 区域时由渲染端接管，离开即恢复穿透。
- 穿透状态用 `setIgnoreMouseEvents(true, { forward: true })`，指针移动仍能投递到渲染端，悬停命中测试与离开恢复不再失灵。
- 插件加载时打印一行启动日志（dsh 0.3 / Node 版本），便于排查插件是否被加载。

## 0.1.17 (2026-12-13)

### 兼容声明收口（只支持 DSH 0.3）

- `dsh.compatibility.dshReleases` 只保留 `0.3.0-rc.1`；`engines.dsh` 改为 `>=0.3.0-rc.1`。peer 依赖保留宽范围，避免 npm ci 在 registry 缺 0.3 peer 包时失败；真正的门禁是 engines 与 dshReleases。
- `engines.node` 对齐 DSH 0.3 的要求：`>=24.22.3`。
- 删除 0.2 的 `webServer.port` 回落：Host 校验只认 `webServer.getOrigin()`，缺失时直接拒绝，不再猜端口放行。
- `bridge-smoke` 补「getOrigin 缺失一律 404」断言。

## 0.1.16 (2026-12-13)

### 兼容 DSH 0.3

- 移除对 `ctx.connection.requestRejection()` / `authorizeIndex()` 的依赖：0.3 已删除这两个接口，路由鉴权改为由宿主按 `auth: 'required'` 完成会话准入。
- Host 校验改用 `webServer.getOrigin()`（形如 `http://127.0.0.1:54321`），0.2 没有 `getOrigin` 时回落到 `webServer.port`；两者都拿不到时一律拒绝，不再放行未校验主机。
- 桌面签名门保留：回环地址 + 精确 Host + 精确 URL + `Origin` 缺失或 `dsh-app://app` + `X-DSH-Session-Card: desktop-v1`；`sec-fetch-site: cross-site` 继续拒绝。
- 拒绝路径只在响应未发送时写 404，避免二次 `writeHead`。
- `bridge-smoke` 同步到 0.3 语义；兼容列表加入 `0.3.0-rc.1`。

## 0.1.15 (2026-12-09)

### 修复

- `package-lock.json` 版本未跟随 `package.json`（0.1.13），导致 `npm ci` 与发布门禁失败；已同步到 0.1.15。
- `card-open` / `card-open-cancel` 的裸 `JSON.parse` 改为 `try/catch`，非法 JSON 返回 400（`invalidJson`）而不是 500「会话浮窗请求失败」。
- helper 关注通知的 `dispose()` 现在会 `clearTimeout` 并清空 timer，关窗后不再多发一次 `readProgress` IPC。

## 0.1.14 (2026-12-07)

### 兼容 DSH 0.2.2

- `engines.dsh` 放宽为 `>=0.2.2-rc.5`：0.2.2 系列里 `ctx.connection` 可能不存在或没有 `requestRejection`，路由鉴权会自动退回「签名桌面请求 + `authorizeIndex`」的旧路径。
- 不改变 0.2.3+ 的行为：存在 `requestRejection` 时仍以宿主围栏为第一道门。

## 0.1.13 (2026-12-06)

### 安全：接入 DSH 0.2.3+ 的宿主准入

- 路由鉴权改为先调用 `ctx.connection.requestRejection(req)`，让宿主的 Host / Origin / 浏览器 cookie 围栏成为第一道门。
- 围栏拒绝时，只放行同时满足以下三条的「签名桌面请求」，否则 404：
  - `Origin: dsh-app://app`
  - 自定义头 `x-dsh-session-card: desktop-v1`
  - 宿主 `ctx.connection.authorizeIndex()` 的签名 cookie 校验通过
- 额外拒绝 `sec-fetch-site: cross-site` 的请求。
- 围栏抛异常时 fail closed（直接 404），不会退化成放行，也不会走签名兜底。
- 宿主没有 `connection.requestRejection`（0.2.3 之前）时，退回原有的双因素检查：回环地址 + 精确 Host + 自定义头 + 签名 cookie。

### 兼容性

- `package.json` 增加 `engines.dsh: ">=0.2.3"`：低于该版本的 DSH 不会安装本包。DSH 0.2.2-rc.5 及更早版本请继续用 0.1.12。
- Electron 运行时、窗口行为、IPC 协议均未改动。

### 修复

- `authorizeIndex()` 已写 401 之后 `deny()` 再次 `writeHead` 会抛 `ERR_STREAM_WRITE_AFTER_END`；现在先检查 `headersSent` / `writableEnded` / `destroyed`。
- 围栏函数抛异常会变成未处理的 Promise rejection 并让请求永久挂起；现在捕获后直接拒绝。

### 测试

- `scripts/bridge-smoke.mjs` 新增三个用例：围栏拒绝 + 签名请求放行、围栏崩溃 fail closed、401 不重复写。
- `npm test`：smoke 52 项 + bridge / desktop / notification / attachment 全部通过。
