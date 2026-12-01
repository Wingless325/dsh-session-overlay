# DSH Card Overlay

给 [DeepSeek Harness](https://github.com/Wingless325/dsh-card-overlay)（DSH）用的桌面浮窗：
**主窗口最小化时缩成一条进度条，点开就是一个能看步骤、能发消息的会话面板。**

![紧凑进度条](docs/card-compact.png)

![展开面板](docs/card-expanded.png)

## 这是什么

DSH 平时是一个常驻窗口，但真正干活的时候你不需要盯着整个界面——你只需要知道：现在在做什么、做到哪一步、有没有在等授权、要不要补一句话。

这个插件就做这一件事：

- **最小化时**：右下角出现 420×94 的紧凑条，显示阶段（处理中 / 等待授权 / 已完成）、已用时长、当前任务，以及「展开 / 关闭」。
- **展开后**：741×503 面板，顶部是多会话标签，中间是会话记录（你 / 回答 / 思考 / 工具调用 / 授权请求 / 子代理进度），底部输入框可以直接给当前会话发消息。
- **不渲染任何宠物**：没有精灵图、没有宠物菜单、没有气泡动画、没有语音。

## 为什么要 fork 一个宠物插件

本项目基于 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)（MIT 许可）的代码。

说直接点：它这套东西对这个项目**完全没用**——精灵动画、宠物菜单、气泡、语音、余额、互动、素材生成，**没有一个用得上**；甚至可以说，连那层「透明窗口 + helper」骨架我本来也完全可以不用，自己从零写反而干净。留着它，纯粹是嫌麻烦、懒得重写。

所以仓库里保留上游代码只为交代来源；这个 fork 不维护它的任何宠物功能，实际用的只有窗口壳和事件管线。


## 功能

- **最小化进度条**：阶段 + 计时 + 当前任务 + 展开/关闭，始终置顶。
- **多会话**：顶部标签列出最近会话，点击切换；显示各自阶段与最近一句话。
- **会话记录**：用户消息、助手回复、思考块、工具调用（连续相同工具折叠为 `×N`）、授权请求、子代理运行进度。
- **真发送**：走宿主 `sessionController.prompt` 把消息注入当前会话，不靠剪贴板模拟。
- **拖动**：标题栏 `-webkit-app-region: drag`，位置写入 `card-window.json`，下次启动恢复。
- **全窗可交互**：不做点击穿透，避免「看得到却点不到」。
- **安全**：授权请求只展示、不代答；点「允许/拒绝」会打开 DSH 对应会话，由你决定。

## 架构

```
DSH 宿主（Cordis 插件）
├─ src/host/card-plugin.ts   注入 sessionController / webServer / workspaceRegistry
├─ src/host/card-feed.ts     session/event → 帧、阶段、多会话快照、长轮询唤醒
├─ src/host/routes/card.ts   card-state(长轮询) / card-history / card-sessions / card-send / card-open
├─ src/host/card-desktop.ts  启动与守护 Electron helper（helper-process.ts）
└─ bridge 前缀 /dsh-pet-7340/*：helper 通过 stdout 协议转发请求

Electron helper（上游骨架）
├─ runtime/electron-helper/card-main.js    主进程入口（bridge / IPC / 单实例）
├─ runtime/electron-helper/main/card.js    BrowserWindow：740×500（紧凑 420×94）、透明置顶、位置持久化
├─ runtime/electron-helper/card.html|css|renderer.js  面板 UI（轮询 /card-state）
└─ runtime/electron-helper/main/watch-desktop.ps1     检测 DSH 主窗口最小化/恢复
```

## 安装

```bash
dsh plugin --profile desktop add dsh-card-overlay
```

装完把插件启用，完全退出 DSH 再启动。展开/收起、拖动、输入框都在浮窗里。

## 构建

```bash
cd dsh-pet
pnpm install
npx tsdown        # 产物在 lib/（DSH 加载 lib/index.js 与 lib/client.js）
```

> 上游的 `npm run types` 存在与本 fork 无关的历史类型错（`builtin-deepseek-asr.ts`），发布构建不跑 `gen-types`。

## 本地安装（开发）

1. 构建出 `dsh-pet/lib/`；
2. 把 `dsh-pet/` 目录链接进 DSH profile：
   `F:/deepseek-harness/web/profiles/desktop/node_modules/dsh-pet` → 本仓库 `dsh-pet/`；
3. 在 profile 的 `package.json` 里把它加进 `dependencies` 与 `dsh.profile.bundles`；
4. 完全退出 DSH 再启动。

`DSH_PET_CARD=1` 时 helper 以卡片模式启动（跳过宠物窗口），运行时由插件注入。

## 已知限制

- 只消费当前宿主会话事件；跨进程/跨机器不可用。
- 「允许/拒绝」按钮定位为「跳转到 DSH 处理」，不代答审批。
- 主要在 Windows 上开发与验证；透明无框窗在部分缩放/多屏组合下可能需要微调。
- 未发布到 npm，需要本地构建与安装。

## 上游与许可

- 来源：[PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)，MIT。
- 本仓库保留 `LICENSE` 与上游版权声明；新增的浮窗改造代码同样以 MIT 发布。
- 上游的宠物功能文档仍在其 `dsh-pet/README.md` 中，仅作参考，本 fork 不使用。
