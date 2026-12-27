import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HelperProcess } from '../src/host/helper/child.ts';
import { installElectronCache } from '../src/host/helper/electron-cache.ts';
import { createFileLogger, tailForTrim } from '../src/host/log-file.ts';
import { handleCardModelRoutes } from '../src/host/routes/card-model.ts';
import { readSessionPage } from '../src/host/routes/card.ts';

// Resolve from this checkout so a cloned release repo tests its own sources.
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (relative) => readFileSync(root + relative, 'utf8');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 1. rc.5 moved the live catalog to modelController.catalog(); the card route must use the injected reader.
{
  let catalogCalls = 0;
  let legacyCalls = 0;
  let projectionCalls = 0;
  const controller = {
    async modelCatalog() { legacyCalls += 1; return { groups: [], failures: [] }; },
    async projections() { projectionCalls += 1; return null; },
    async selectModel() { throw new Error('not used'); },
  };
  const models = {
    controller,
    async catalog() {
      catalogCalls += 1;
      return {
        groups: [{
          id: 'deepseek', name: 'DeepSeek',
          models: [{
            id: 'deepseek-flash', name: 'DeepSeek Flash',
            reasoning: { defaultEffort: 'high', efforts: [{ id: 'high', name: 'High' }] },
          }],
        }],
        failures: [{}],
      };
    },
    defaultSelection: () => ({ provider: 'deepseek', model: 'deepseek-flash', reasoningEffort: 'high' }),
    liveSelection: () => undefined,
  };
  const result = await handleCardModelRoutes(
    models,
    { rest: 'card-models', method: 'GET', url: new URL('http://localhost/card-models') },
    () => false,
    new AbortController().signal,
  );
  assert.equal(result?.kind, 'json');
  assert.equal(result?.status, 200);
  assert.equal(result?.obj?.ok, true);
  assert.equal(catalogCalls, 1);
  assert.equal(legacyCalls, 0);
  assert.equal(projectionCalls, 0);
  assert.deepEqual(result?.obj?.groups, [{
    id: 'deepseek', name: 'DeepSeek',
    models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash', defaultEffort: 'high', efforts: [{ id: 'high', name: 'High' }] }],
  }]);
  assert.equal(result?.obj?.unavailable, 1);

  const failed = await handleCardModelRoutes(
    { ...models, catalog: async () => { throw new Error('catalog unavailable'); } },
    { rest: 'card-models', method: 'GET', url: new URL('http://localhost/card-models') },
    () => false,
    new AbortController().signal,
  );
  assert.equal(failed?.obj?.ok, false);
  assert.equal(failed?.obj?.reason, 'generate-error');
  assert.match(read('src/host/card-plugin.ts'), /typeof modelController\?\.catalog === 'function' \? modelController\.catalog\(\) : controller\.modelCatalog\(\)/);
  console.log('PASS card-models uses modelController catalog and preserves its failure count');
}

// 2. A helper that exhausts its restart budget must notify the host so the host can revive it later.
{
  const oldMax = process.env.DSH_PET_RESTART_MAX_FAILURES;
  const oldBase = process.env.DSH_PET_RESTART_BASE_MS;
  process.env.DSH_PET_RESTART_MAX_FAILURES = '1';
  const noise = { info() {}, warn() {}, error() {}, debug() {} };
  let helper;
  try {
    const opened = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('onCircuitOpen was not called')), 5000);
      helper = new HelperProcess({
        command: process.execPath,
        args: ['-e', 'process.exit(3)'],
        env: {},
        onCircuitOpen: () => { clearTimeout(timeout); resolve(true); },
      }, noise);
      helper.start();
    });
    assert.equal(opened, true);
    assert.match(read('src/host/card-plugin.ts'), /onCircuitOpen: \(\) => \{/);
  } finally {
    helper?.stop('test done');
    if (oldMax === undefined) delete process.env.DSH_PET_RESTART_MAX_FAILURES; else process.env.DSH_PET_RESTART_MAX_FAILURES = oldMax;
    if (oldBase === undefined) delete process.env.DSH_PET_RESTART_BASE_MS; else process.env.DSH_PET_RESTART_BASE_MS = oldBase;
  }
  console.log('PASS helper reports a tripped circuit breaker to its owner');
}

// 3. Repairing a half-extracted cache must replace the stale directory and leave no .incomplete-* debris.
{
  const parent = mkdtempSync(join(tmpdir(), 'dsh-session-overlay-cache-'));
  const directory = join(parent, 'electron-cache');
  try {
    mkdirSync(join(directory, 'old-partial'), { recursive: true });
    writeFileSync(join(directory, 'old-partial', 'broken.txt'), 'stale');
    const executable = await installElectronCache(directory, 'electron.exe', 5000, async (staging, signal) => {
      signal.throwIfAborted();
      mkdirSync(staging, { recursive: true });
      writeFileSync(join(staging, 'electron.exe'), 'fresh-cache');
    });
    assert.equal(readFileSync(executable, 'utf8'), 'fresh-cache');
    assert.deepEqual(readdirSync(parent), ['electron-cache']);
    assert.equal(existsSync(join(directory, 'old-partial')), false);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
  console.log('PASS repairing an incomplete Electron cache removes the stale directory');
}

// 4. Log trimming still keeps a bounded file and synchronous flush does not lose the trailing line.
{
  const dir = mkdtempSync(join(tmpdir(), 'dsh-session-overlay-log-'));
  const file = join(dir, 'card.log');
  try {
    const logger = createFileLogger({ file, maxBytes: 400, keepBytes: 180, flushThreshold: 1, flushIntervalMs: 60000 });
    logger.info('x'.repeat(700));
    await logger.flush();
    assert.ok(statSync(file).size <= 180, 'trimmed log should be at most keepBytes');
    logger.info('tail-marker');
    logger.dispose();
    assert.match(readFileSync(file, 'utf8'), /tail-marker\n$/);
    assert.ok(statSync(file).size <= 400, 'dispose flush should not grow over maxBytes after trimming');
    const tail = tailForTrim(Buffer.from('a'.repeat(50) + 'b'.repeat(50)), 20);
    assert.equal(tail.toString(), 'b'.repeat(20));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log('PASS log trimming stays bounded and dispose keeps the final line');
}

// 5. Regression guards for source-level fixes that are awkward to exercise without a packaged DSH window.
assert.match(read('src/client/shortcut-settings.ts'), /if \(!response\.ok\) throw new Error\('settings request failed: ' \+ response\.status\)/);
assert.match(read('src/client/card-desktop.ts'), /\[data-chat-motion="collapse"\] \*\)/);
assert.match(read('runtime/electron-helper/main/card.js'), /function onDisplayChange\(\) \{[\s\S]*?keepInWorkArea\(\);[\s\S]*?saveBounds\(\);[\s\S]*?updateVisibility\(\);/);
assert.match(read('runtime/electron-helper/card-renderer.js'), /function edgeAtViewport\(x, y\) \{\n  \/\/[^\n]+\n(?:  \/\/[^\n]+\n)*  if \(listOpen\) return '';/);
assert.match(read('runtime/electron-helper/main/window-border.js'), /process\.env\.SystemRoot \|\| 'C:\\\\Windows'/);
assert.match(read('runtime/electron-helper/main/card.js'), /thickFrame: false/);
assert.match(read('runtime/electron-helper/main/card.js'), /roundedCorners: false/);
assert.match(read('src/client/card-desktop.ts'), /ctx\.inject\(\['sessions', 'uiWorkspace', 'uiSession'\]/);
assert.match(read('src/client/card-desktop.ts'), /try \{ legacyStatus = ready\.uiSession\.sessionStatus; \} catch \{ legacyStatus = undefined; \}/);
assert.match(read('src/client/card-desktop.ts'), /scope\.get\('uiSession:sessionStatus'\)/);
assert.match(read('src/client/card-desktop.ts'), /ready\.inject\(\['uiSession:sessionStatus'\]/);
assert.doesNotMatch(read('src/client/card-desktop.ts'), /inject\(\['uiSession\.sessionStatus'\]/);
assert.doesNotMatch(read('src/client/card-desktop.ts'), /^\s*inject: \['sessions'/m);
// DSH 0.4 removed controller.page() in favour of events(); the adapter must support both shapes.
{
  const signal = new AbortController().signal;
  const next = await readSessionPage({
    events: async () => ({ cursor: 2, records: [{ type: 'event', event: { type: 'x', seq: 1 } }], hasMore: true }),
  }, { address: { kind: 'session', sessionId: 's' }, maxMessages: 2 }, signal);
  assert.deepEqual(next, { cursor: 2, records: [{ type: 'event', event: { type: 'x', seq: 1 } }], hasMore: true });
  const legacy = await readSessionPage({
    page: async () => ({ records: [{ event: { type: 'y' } }], hasMore: false }),
  }, {}, signal);
  assert.deepEqual(legacy, { records: [{ event: { type: 'y' } }], hasMore: false });
}
console.log('PASS source guards: shortcut polling, collapsed replies, display-change bounds, listOpen resize, powershell path');
