'use strict';

const { basename, extname, isAbsolute, join } = require('node:path');
const { mkdtemp, open, rmdir, stat, unlink, writeFile } = require('node:fs/promises');

const imageTypes = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'], ['.webp', 'image/webp'],
]);
const pasteExtensions = new Map([
  ['image/png', '.png'], ['image/jpeg', '.jpg'], ['image/gif', '.gif'], ['image/webp', '.webp'],
]);
const textExtensions = new Set(['.txt', '.md', '.csv', '.tsv', '.json', '.jsonl', '.log', '.xml', '.yaml', '.yml', '.js', '.ts', '.css', '.py', '.html', '.toml']);
const MAX_INLINE_IMAGE = 160 * 1024;
const MAX_DECODE_IMAGE = 12 * 1024 * 1024;
const MAX_PASTE_BYTES = 32 * 1024 * 1024;
const TEXT_PREVIEW_BYTES = 4096;

async function readPrefix(file, maximum) {
  const input = await open(file, 'r');
  try {
    const bytes = Buffer.alloc(maximum);
    let offset = 0;
    while (offset < maximum) {
      const { bytesRead } = await input.read(bytes, offset, maximum - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return bytes.subarray(0, offset);
  } finally {
    await input.close();
  }
}

async function imagePreview(file, ext, size, nativeImage) {
  const mediaType = imageTypes.get(ext);
  if (!size || size > MAX_DECODE_IMAGE) return;
  const canScale = mediaType === 'image/png' || mediaType === 'image/jpeg';
  if (size > MAX_INLINE_IMAGE && !canScale) return;
  const data = await readPrefix(file, size + 1);
  if (data.length !== size) return;
  if (data.length <= MAX_INLINE_IMAGE) return { kind: 'image', src: 'data:' + mediaType + ';base64,' + data.toString('base64') };
  if (!canScale) return;
  const image = nativeImage.createFromBuffer(data);
  if (image.isEmpty()) return;
  const { width, height } = image.getSize();
  const largest = Math.max(width, height);
  const thumbnail = largest > 640 ? image.resize(width >= height ? { width: 640 } : { height: 640 }) : image;
  const compressed = thumbnail.toJPEG(78);
  if (compressed.length <= MAX_INLINE_IMAGE) return { kind: 'image', src: 'data:image/jpeg;base64,' + compressed.toString('base64') };
}

async function textPreview(file, size) {
  if (!size) return { kind: 'text', text: '', truncated: false };
  const bytes = await readPrefix(file, TEXT_PREVIEW_BYTES + 1);
  const truncated = bytes.length > TEXT_PREVIEW_BYTES;
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, TEXT_PREVIEW_BYTES), { stream: truncated });
  if (!text.includes('\0')) return { kind: 'text', text, truncated };
}

function createAttachmentStager({ tempPath, nativeImage, upload }) {
  async function stage(sessionId, file) {
    const name = basename(file);
    try {
      const info = await stat(file);
      if (!info.isFile()) return { ok: false, message: '请选择文件：' + name };
      const result = await upload(sessionId, file);
      if (!result?.ok) return result;
      const ext = extname(name).toLowerCase();
      const preview = imageTypes.has(ext) ? imagePreview(file, ext, info.size, nativeImage) :
        textExtensions.has(ext) ? textPreview(file, info.size) : undefined;
      return { ...result, size: info.size, preview: await preview?.catch(() => undefined) };
    } catch {
      return { ok: false, message: '无法添加 ' + name };
    }
  }

  async function addFiles(sessionId, files) {
    if (!Array.isArray(files)) return [];
    const paths = [...new Set(files.filter((file) => typeof file === 'string' && isAbsolute(file)))];
    const results = [];
    for (const file of paths) results.push(await stage(sessionId, file));
    return results;
  }

  async function pasteImage(sessionId, mime, bytes) {
    const ext = pasteExtensions.get(mime);
    if (!ext || !(bytes instanceof Uint8Array) || !bytes.byteLength) return [{ ok: false, message: '剪贴板图片不可用' }];
    if (bytes.byteLength > MAX_PASTE_BYTES) return [{ ok: false, message: '截图超过 32 MB，请缩小后再粘贴' }];
    const name = '截图-' + new Date().toISOString().slice(0, 19).replace(/:/g, '-') + ext;
    const dir = await mkdtemp(join(tempPath, 'dsh-overlay-paste-'));
    const file = join(dir, name);
    try {
      await writeFile(file, bytes, { flag: 'wx' });
      return [await stage(sessionId, file)];
    } finally {
      await unlink(file).catch(() => {});
      await rmdir(dir).catch(() => {});
    }
  }

  return { addFiles, pasteImage };
}

module.exports = { createAttachmentStager };
