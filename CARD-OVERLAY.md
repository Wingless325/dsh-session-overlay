# DSH 会话浮窗（card overlay fork）

基于 [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)（MIT）改造：**不要宠物**，只保留一个直角、透明、置顶的会话浮窗。

## 行为

- DSH 主窗口最小化时，屏幕右下角出现紧凑进度条（420×94）：阶段、已用时长、当前任务、展开/关闭。
- 点「展开」变成 740×500 的面板：顶部会话栏、会话记录（用户/助手/思考/工具/授权帧）、底部输入框。
- 拖动：`-webkit-app-region: drag`（标题栏与紧凑卡），按钮区为 `no-drag`。
- 发送：走宿主 `sessionController.prompt`，真正把消息送进会话，不再用剪贴板降级。
- 不渲染任何宠物、精灵图或宠物菜单。

## 入口与构建

- 宿主入口：`dsh-pet/tsdown.config.mjs` 把 `index` 指向 `src/host/card-plugin.ts`，`client` 指向 `src/client/card-desktop.ts`。
- Helper 入口：`runtime/electron-helper/card-main.js`（Electron 主进程），窗口逻辑在 `runtime/electron-helper/main/card.js`。
- 构建：

```bash
cd dsh-pet
pnpm install
npx tsdown        # 产物在 lib/，DSH 加载 lib/index.js 与 lib/client.js
```

## 安装到本地 DSH（开发）

```powershell
# 用本地目录安装（pnpm 会建 symlink，改完 lib/ 后重启 DSH 即生效）
dsh plugin --profile desktop add D:\path\to\dsh-pet
# 或本仓库用 plugin_manager 的 install_bundle 指向 dsh-pet 目录
```

## 已知限制

- 授权（approval）只能展示，点「查看授权」跳回主窗口，不能在浮窗内批准（宿主未暴露回答接口）。
- 浮窗在 Windows 上恒为置顶（`screen-saver` 层级），没有点击穿透开关。
- `lib/` 为构建产物，不入库。

## 与上游的差异

只做了「会话浮窗」一条线：新增 `src/host/card-*.ts`、`src/host/routes/card.ts`、`src/client/card-desktop.ts`、`runtime/electron-helper/card-*`、`runtime/electron-helper/main/{card.js,watch-desktop.ps1}`，并改了 `main/bridge.js`、`package.json`（client inject）、`tsdown.config.mjs`。宠物相关代码原样保留，未删除。
