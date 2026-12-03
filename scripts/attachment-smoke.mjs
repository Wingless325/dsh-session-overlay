import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { createAttachmentStager } from '../runtime/electron-helper/main/attachments.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kv9sAAAAASUVORK5CYII=', 'base64');
const listeners = new Map();
const calls = [];
let bridge;
const timers = [];
const source = readFileSync(new URL('../runtime/electron-helper/card-preload.js', import.meta.url), 'utf8');
runInNewContext(source, {
  require(name) {
    assert.equal(name, 'electron');
    return {
      contextBridge: { exposeInMainWorld(_name, value) { bridge = value; } },
      ipcRenderer: { invoke(...args) { calls.push(args); return [{ ok: true }]; } },
      webUtils: { getPathForFile(file) { return file.nativePath; } },
    };
  },
  window: { addEventListener(name, callback) { listeners.set(name, callback); } },
  setTimeout(callback) { timers.push(callback); },
  Uint8Array,
});
const fakeImage = { type: 'image/png', size: png.length, async arrayBuffer() { return Uint8Array.from(png).buffer; } };
const paste = (isTrusted) => ({
  isTrusted,
  target: { id: 'draft' },
  clipboardData: { items: [{ kind: 'file', type: fakeImage.type, getAsFile: () => fakeImage }] },
});
listeners.get('paste')(paste(false));
assert.equal((await bridge.pasteImage('session'))[0].ok, false);
listeners.get('paste')(paste(true));
assert.equal((await bridge.pasteImage('session'))[0].ok, true);
assert.deepEqual(calls[0].slice(0, 3), ['dsh-card:paste-image', 'session', 'image/png']);
assert.deepEqual(Buffer.from(calls[0][3]), png);
assert.equal((await bridge.pasteImage('session'))[0].ok, false);

const filePath = join(tmpdir(), 'selected.txt');
const drop = (isTrusted) => ({
  isTrusted,
  target: { closest: () => true },
  dataTransfer: { files: [{ nativePath: filePath }] },
});
listeners.get('drop')(drop(false));
assert.equal((await bridge.dropFiles('session'))[0].ok, false);
listeners.get('drop')(drop(true));
assert.equal((await bridge.dropFiles('session'))[0].ok, true);
assert.equal(calls[1][0], 'dsh-card:drop-files');
assert.equal(calls[1][1], 'session');
assert.deepEqual(Array.from(calls[1][2]), [filePath]);
listeners.get('drop')(drop(true));
for (const clear of timers.splice(0)) clear();
assert.equal((await bridge.dropFiles('session'))[0].ok, false);

const temp = realpathSync(tmpdir());
const root = mkdtempSync(join(temp, 'dsh-attachment-test-'));
const uploads = [];
let fail = false;
const stager = createAttachmentStager({
  tempPath: root,
  nativeImage: {},
  async upload(session, file) {
    uploads.push({ session, file, data: readFileSync(file) });
    return fail ? { ok: false, message: 'stub upload rejected' } : { ok: true, receiptId: randomUUID(), name: basename(file) };
  },
});
try {
  const text = join(root, 'dropped.txt');
  writeFileSync(text, '草稿预览');
  const [added] = await stager.addFiles('session', [text, text]);
  assert.deepEqual(added.preview, { kind: 'text', text: '草稿预览', truncated: false });
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].session, 'session');

  const [pasted] = await stager.pasteImage('session', 'image/png', new Uint8Array(png));
  assert.equal(pasted.ok, true);
  assert.equal(pasted.size, png.length);
  assert.match(pasted.name, /^截图.*\.png$/);
  assert.equal(pasted.preview.src, 'data:image/png;base64,' + png.toString('base64'));
  assert.deepEqual(uploads[1].data, png);
  assert.equal(existsSync(uploads[1].file), false);
  assert.equal(existsSync(dirname(uploads[1].file)), false);

  fail = true;
  const [rejected] = await stager.pasteImage('session', 'image/png', png);
  assert.equal(rejected.ok, false);
  assert.equal(existsSync(dirname(uploads[2].file)), false);
  assert.deepEqual(readdirSync(root), ['dropped.txt']);
} finally {
  if (dirname(root) === temp && basename(root).startsWith('dsh-attachment-test-')) rmSync(root, { recursive: true, force: true });
}
console.log('PASS paste and drop require one trusted event, preserve screenshot bytes and clean up temporary files on success or failure');
