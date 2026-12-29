// 静态 smoke 检查：不依赖 Electron / DSH，可在 CI 里跑。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
let passed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    failures.push(name + (detail ? ` (${detail})` : ''));
    console.log(`FAIL ${name}${detail ? ` (${detail})` : ''}`);
  }
}

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
check('package name', pkg.name === 'dsh-session-overlay', pkg.name);
check('bundle patch', pkg.dsh?.bundle?.patch === './cordis.patch.yml');
check('bundle 声明仅 Windows', JSON.stringify(pkg.dsh?.bundle?.platforms) === '["win32"]');
const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
check('锁文件版本与发布版本一致', lock.version === pkg.version && lock.packages?.['']?.version === pkg.version);
check('锁定的构建版本与 package.json 一致', ['tsdown', 'rolldown'].every((name) => lock.packages?.['node_modules/' + name]?.version === pkg.devDependencies?.[name]));
check('files 含 runtime', (pkg.files ?? []).includes('runtime/electron-helper'));
check('compat 声明 0.3.0-rc.1~rc.5 与 0.4.0-rc.1/rc.2', JSON.stringify(Object.keys(pkg.dsh?.compatibility?.dshReleases ?? {})) === '["0.3.0-rc.1","0.3.0-rc.2","0.3.0-rc.3","0.3.0-rc.4","0.3.0-rc.5","0.4.0-rc.1","0.4.0-rc.2"]');
check('engines 对齐 DSH 0.3~0.4 / Node 24.22.3', pkg.engines?.dsh === '>=0.3.0-rc.1 <0.5.0-0' && pkg.engines?.node === '>=24.22.3');

const patch = readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8');
check('patch entry id', patch.includes('- id: dsh-session-overlay'));
check('patch entry name', patch.includes("name: 'dsh-session-overlay'"));
check('patch 无宠物 entry', !patch.includes('- id: dsh-pet') && !patch.includes("name: 'dsh-pet'"));

for (const file of ['lib/index.js', 'lib/client.js']) {
  check(`build 产物 ${file}`, existsSync(path.join(root, file)));
}

const helperFiles = [
  'card-main.js',
  'card-preload.js',
  'card-renderer.js',
  'card-markdown.js',
  'card.html',
  'card.css',
  'main/card.js',
  'main/shortcut.js',
  'main/display-settings.js',
  'main/bridge.js',
  'main/attachments.js',
  'main/watch-desktop.ps1',
  'host-liveness.js',
  'range.js',
];
for (const file of helperFiles) {
  check(`helper 文件 ${file}`, existsSync(path.join(root, 'runtime/electron-helper', file)));
}

for (const file of helperFiles.filter((name) => name.endsWith('.js'))) {
  try {
    execFileSync(process.execPath, ['--check', path.join(root, 'runtime/electron-helper', file)], { stdio: 'pipe' });
    passed += 1;
    console.log(`PASS node --check ${file}`);
  } catch (error) {
    failures.push(`node --check ${file}: ${error.message}`);
    console.log(`FAIL node --check ${file}`);
  }
}

const renderer = readFileSync(path.join(root, 'runtime/electron-helper/card-renderer.js'), 'utf8');
const feed = readFileSync(path.join(root, 'src/host/card-feed.ts'), 'utf8');
check('渲染端不做穿透切换', renderer.includes('setIgnoreMouseEvents') === false);
check('拖动/缩放用 pointer capture', renderer.includes('setPointerCapture') && renderer.includes('releasePointerCapture'));
check('工具行前缀', renderer.includes('工具调用 ·'));
check('思考行前缀', renderer.includes('思考 ·'));
check('授权按钮文案', renderer.includes('去 DSH 处理') && !renderer.includes('查看请求'));
const idleCss = readFileSync(path.join(root, 'runtime/electron-helper/card.css'), 'utf8');
const idleHtml = readFileSync(path.join(root, 'runtime/electron-helper/card.html'), 'utf8');
check(
  '空闲待命态有独立视觉',
  renderer.includes("progressCard.dataset.idle = idleState ? 'true' : 'false'") &&
    renderer.includes('document.body.dataset.idle = idleState') &&
    idleCss.includes("body[data-mode='compact'][data-idle='true']") &&
    idleCss.includes(".progress-card[data-idle='true'] .idle-orb") &&
    idleHtml.includes('idle-orb') &&
    idleHtml.includes('idle-heading'),
);

const clientDesktop = readFileSync(path.join(root, 'src/client/card-desktop.ts'), 'utf8');
check(
  '桌面同步失败后强制重试',
  clientDesktop.includes('if (!force && signature === lastSent && !retrying) return;') &&
    clientDesktop.includes('if (!result.ok) {') &&
    clientDesktop.includes('if (!stopped) retrying = true;'),
);
check(
  '滚动只合并节流不打断在飞长轮询',
  clientDesktop.includes('let inFlightSignature: string | undefined;') &&
    clientDesktop.includes('if (selection.sessionId !== inFlightSessionId) controller?.abort();') &&
    clientDesktop.includes('let scrollTimer: ReturnType<typeof setTimeout> | undefined;') &&
    clientDesktop.includes("document.addEventListener('scroll', onScroll, true)") &&
    clientDesktop.includes('if (!inFlight) void sync();'),
);
const cardJs = readFileSync(path.join(root, 'runtime/electron-helper/main/card.js'), 'utf8');
check(
  '透明 padding 默认穿透、卡片命中才接管',
  cardJs.includes('setIgnoreMouseEvents(!interactive, { forward: true })') &&
    cardJs.includes('applyMousePassthrough()') &&
    cardJs.includes('function setInteractive(on)'),
);
check('全屏按浮窗所在显示器隐藏', cardJs.includes("if (blocksFullscreen()) return 'fullscreen'") && cardJs.includes('fullscreenDisplays.includes(currentDisplay().id)'));

const watcher = readFileSync(path.join(root, 'runtime/electron-helper/main/watch-desktop.ps1'), 'utf8');
check(
  'watcher 输出最小化、托盘隐藏和全屏状态',
  watcher.includes('"minimized"') && watcher.includes('"hidden"') && watcher.includes('"fullscreenPoints"'),
);
check('watcher 支持 -Once', watcher.includes('[switch]$Once'));

const preload = readFileSync(path.join(root, 'runtime/electron-helper/card-preload.js'), 'utf8');
const mainJs = readFileSync(path.join(root, 'runtime/electron-helper/card-main.js'), 'utf8');
const css = readFileSync(path.join(root, 'runtime/electron-helper/card.css'), 'utf8');
check('拖动 IPC 已接线', preload.includes('cardDragStart') && mainJs.includes('dsh-card:drag-start') && typeof cardJs === 'string' && cardJs.includes('function startDrag('));
check('渲染端自定义拖动', renderer.includes('dragZone') && renderer.includes('cardDragStart'));
check('不再使用 app-region 拖动', !css.includes('-webkit-app-region: drag'));
check('问题调用折成 question 帧', feed.includes('QUESTION_TOOLS') && feed.includes("push('question'"));
check('渲染端显示问题行', renderer.includes("frame.kind === 'question'"));
check('默认位置在左下、避开宠物右下', cardJs.includes('x: area.x + 24,'));

if (failures.length > 0) {
  console.error(`\n${failures.length} 项失败：`);
  for (const failure of failures) console.error(' - ' + failure);
  process.exit(1);
}
console.log(`\n${passed} 项通过`);
