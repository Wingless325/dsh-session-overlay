import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { lock } from 'proper-lockfile';

export function isNonEmptyFile(path: string): boolean {
  try {
    const stat = statSync(path);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/** Stage an installation privately and publish the complete directory while holding its lock. */
export async function installElectronCache(
  directory: string,
  relativeExecutable: string,
  timeoutMs: number,
  extractInto: (directory: string, signal: AbortSignal) => Promise<void>,
): Promise<string> {
  const parent = dirname(directory);
  mkdirSync(parent, { recursive: true });
  const cacheRoot = realpathSync(parent);
  const target = join(cacheRoot, basename(directory));
  const executable = join(target, relativeExecutable);
  if (isNonEmptyFile(executable)) return executable;

  const controller = new AbortController();
  const retryIntervalMs = 1000;
  const staleMs = 60_000;
  const release = await lock(target, {
    realpath: false,
    stale: staleMs,
    update: 10_000,
    retries: {
      retries: Math.ceil((timeoutMs + staleMs) / retryIntervalMs),
      factor: 1,
      minTimeout: retryIntervalMs,
      maxTimeout: retryIntervalMs,
    },
    onCompromised: (error) => controller.abort(error),
  });
  try {
    // Another process may have completed the installation while we waited.
    if (isNonEmptyFile(executable)) return executable;
    const staging = mkdtempSync(join(cacheRoot, '.extract-'));
    try {
      await extractInto(staging, controller.signal);
      controller.signal.throwIfAborted();
      if (!isNonEmptyFile(join(staging, relativeExecutable))) throw new Error('Electron archive contains no executable');
      // A previous failed/incomplete cache is never usable. Replace it instead of leaving an
      // .incomplete-* directory behind on every repair attempt.
      if (existsSync(target)) rmSync(target, { recursive: true, force: true });
      renameSync(staging, target);
      return executable;
    } finally {
      if (dirname(staging) === cacheRoot && basename(staging).startsWith('.extract-')) {
        rmSync(staging, { recursive: true, force: true });
      }
    }
  } finally {
    if (controller.signal.aborted) await release().catch(() => {});
    else await release();
  }
}
