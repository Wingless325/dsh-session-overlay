import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { installElectronCache } from '../src/host/helper/electron-cache.ts';

async function installInWorker(directory, hold) {
  if (!hold) process.send({ ready: true });
  const executable = await installElectronCache(directory, 'electron.exe', 2000, async (staging) => {
    appendFileSync(join(dirname(directory), 'installations'), 'download\n');
    writeFileSync(join(staging, 'electron.exe'), 'fixture executable');
    if (!hold) return;
    const allowed = once(process, 'message');
    process.send({ staged: true });
    await allowed;
  });
  process.send({ executable });
  process.disconnect();
}

async function checkDownloadLock() {
  const temp = realpathSync(tmpdir());
  const root = mkdtempSync(join(temp, 'dsh-electron-cache-'));
  const target = join(root, 'electron');
  const children = [];
  const launch = (hold) => {
    const child = fork(fileURLToPath(import.meta.url), ['worker', target, hold ? 'hold' : 'run'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const exited = once(child, 'exit');
    children.push({ child, exited });
    return child;
  };
  const receive = (child) => once(child, 'message', { signal: AbortSignal.timeout(6000) }).then(([value]) => value);
  try {
    const first = launch(true);
    assert.deepEqual(await receive(first), { staged: true });
    assert.equal(existsSync(join(target, 'electron.exe')), false);
    assert.equal(existsSync(target + '.lock'), true);
    const second = launch(false);
    assert.deepEqual(await receive(second), { ready: true });
    await delay(100);
    assert.equal(readFileSync(join(root, 'installations'), 'utf8'), 'download\n');
    assert.equal(existsSync(join(target, 'electron.exe')), false);
    const results = [receive(first), receive(second)];
    first.send('finish');
    for (const result of await Promise.all(results)) assert.equal(result.executable, join(target, 'electron.exe'));
    await Promise.all(children.map(({ exited }) => exited));
    assert.equal(readFileSync(join(root, 'installations'), 'utf8'), 'download\n');
    assert.equal(existsSync(target + '.lock'), false);

    const failed = join(root, 'failed');
    await assert.rejects(installElectronCache(failed, 'electron.exe', 2000, async (staging) => {
      writeFileSync(join(staging, 'electron.exe'), 'unfinished');
      throw new Error('fixture extract failed');
    }), /fixture extract failed/);
    assert.equal(existsSync(failed), false);
    assert.equal(existsSync(failed + '.lock'), false);
    await installElectronCache(failed, 'electron.exe', 2000, async (staging) => {
      writeFileSync(join(staging, 'electron.exe'), 'verified retry');
    });
    assert.equal(readFileSync(join(failed, 'electron.exe'), 'utf8'), 'verified retry');
    console.log('PASS Electron cache installation is atomic across processes and a failed extraction can be retried');
  } finally {
    for (const { child } of children) if (child.exitCode === null && child.signalCode === null) child.kill();
    await Promise.allSettled(children.map(({ exited }) => exited));
    if (dirname(root) === temp && basename(root).startsWith('dsh-electron-cache-')) rmSync(root, { recursive: true, force: true });
  }
}

function checkImages() {
  const shell = readFileSync(new URL('../runtime/electron-helper/card.html', import.meta.url), 'utf8');
  assert.match(shell, /img-src data:\s*"/);
  const source = readFileSync(new URL('../runtime/electron-helper/card-renderer.js', import.meta.url), 'utf8');
  const fn = source.slice(source.indexOf('function markdownImage('), source.indexOf('function updateFrame('));
  const markup = [];
  const lookups = [];
  const context = {
    node: (_tag, _class, text) => text,
    sessionId: 'a',
    imageElement: (_name, load) => load,
    readImage: (query) => { lookups.push(query.source); return 'data:image/png;base64,AA=='; },
  };
  const draw = runInNewContext(fn + '\nmarkdownImage', context);
  const parent = { append(value) { markup.push(value); } };
  for (const remote of ['https://example.invalid/image.png', '//example.invalid/image.png', '\\\\host\\share\\image.png']) {
    draw(parent, remote, '图片');
    assert.equal(markup.at(-1), '图片 · 外部图片已屏蔽');
  }
  assert.deepEqual(lookups, []);
  draw(parent, 'data:image/png;base64,AA==', '内嵌');
  assert.equal(markup.at(-1)(), 'data:image/png;base64,AA==');
  assert.deepEqual(lookups, []);
  draw(parent, 'C:\\workspace\\image.png', '工作区图片');
  markup.at(-1)();
  assert.deepEqual(lookups, ['C:\\workspace\\image.png']);
  console.log('PASS external Markdown images make no request; embedded and workspace images still render');
}

async function checkStatusInjection() {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-session-status'));
  let plugin;
  globalThis.location = { protocol: 'dsh-app:', hostname: 'app' };
  globalThis.window = {
    dshDesktop: { protocolVersion: 1 },
    __ModuleLoader__: { load(definition) { plugin = definition.factory(() => ({})); } },
  };
  await import('../src/client/card-desktop.ts');
  try {
    const status = { getSnapshot: () => new Map(), subscribe: () => () => {} };
    let installed = 0;
    let injectStatus;
    const legacy = {
      sessions: {},
      uiWorkspace: {},
      uiSession: { sessionStatus: status },
      get: () => undefined,
      effect() { installed++; },
    };
    const legacyRoot = {
      inject(names, setup) {
        if (names[0] === 'slots') assert.deepEqual(names, ['slots', 'shortcuts']);
        else { assert.deepEqual(names, ['sessions', 'uiWorkspace', 'uiSession']); setup(legacy); }
      },
    };
    plugin.apply(legacyRoot);
    assert.equal(installed, 1);
    let currentReady = false;
    let injectCore;
    const current = {
      sessions: {},
      uiWorkspace: {},
      uiSession: {},
      get(name) { return currentReady && name === 'uiSession:sessionStatus' ? status : undefined; },
      effect() { installed++; },
      inject(names, setup) {
        if (names[0] === 'uiSession:sessionStatus') injectStatus = setup;
      },
    };
    const currentRoot = {
      inject(names, setup) {
        if (names[0] === 'slots') assert.deepEqual(names, ['slots', 'shortcuts']);
        else { assert.deepEqual(names, ['sessions', 'uiWorkspace', 'uiSession']); injectCore = setup; }
      },
    };
    plugin.apply(currentRoot);
    assert.equal(installed, 1);
    assert.equal(typeof injectCore, 'function', 'current DSH waits for the core UI services in a child scope');
    injectCore(current);
    assert.equal(typeof injectStatus, 'function', 'current DSH waits for the uiSession:sessionStatus inject');
    currentReady = true;
    injectStatus(current);
    assert.equal(installed, 2);
    console.log('PASS current DSH waits for the uiSession:sessionStatus inject and legacy rc.x uses its existing status table');
  } finally {
    delete globalThis.window;
    delete globalThis.location;
  }
}

if (process.argv[2] === 'worker') await installInWorker(process.argv[3], process.argv[4] === 'hold');
else {
  await checkDownloadLock();
  checkImages();
  await checkStatusInjection();
}
