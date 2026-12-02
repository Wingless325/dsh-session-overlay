import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Buffer } from 'node:buffer';

const imageFormats = {
  '.png': 'image/png',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
} as const;
type ImageType = (typeof imageFormats)[keyof typeof imageFormats];
const knownImageTypes = new Set<string>(Object.values(imageFormats));
export type ImageRef = {
  attachmentId: string;
  mediaType: ImageType;
  width: number;
  height: number;
  bytes: number;
  name?: string;
};
export type FrameMedia = { id: string; name: string; mediaType?: ImageType; attachment?: ImageRef; data?: string };
type Upload = { sessionId: string; data: AsyncIterable<Uint8Array>; signal?: AbortSignal; name: string };
export type CardMediaServices = {
  fileUploads?: {
    resolve?(agent: { session: unknown }, receiptId: string): unknown;
    uploadStream(input: Upload): Promise<{ receiptId: string }>;
    uploadImageStream(input: Upload & { mediaType: ImageType }): Promise<{ receiptId: string }>;
  };
  liveAgent?(sessionId: string): { session: unknown } | undefined;
  fs?: {
    resolve(path: string, options: { signal: AbortSignal }): Promise<unknown>;
    readBytes(target: unknown, signal: AbortSignal, maxBytes: number): Promise<Uint8Array>;
  };
  maxImageBytes?: number;
};

export function messageMedia(message: unknown, frameId: string): FrameMedia[] {
  const body = (message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(body)) return [];
  return body.flatMap((part, index): FrameMedia[] => {
    if (part?.type !== 'image' && part?.type !== 'file') return [];
    const id = frameId + '/' + index;
    const attachment = part.attachment;
    const name =
      typeof attachment?.name === 'string' ? attachment.name : typeof part.name === 'string' ? part.name : undefined;
    if (part.type === 'file') return [{ id, name: name || '文件附件' }];
    const mediaType = attachment?.mediaType ?? part.mediaType ?? part.mimeType;
    if (!knownImageTypes.has(mediaType)) return [];
    if (typeof attachment?.attachmentId === 'string') return [{ id, name: name || '图片', mediaType, attachment }];
    if (typeof part.data === 'string') return [{ id, name: name || '图片', mediaType, data: part.data }];
    return [];
  });
}

export const markdownImages = /!\[[^\]\r\n]*\]\((<[^>\r\n]+>|[^)\r\n]+)\)/g;

export function markdownSources(text: string): string[] {
  return [...text.matchAll(markdownImages)].map((match) => match[1].trim().replace(/^<|>$/g, ''));
}

function typeForPath(file: string): ImageType | undefined {
  return imageFormats[extname(file).toLowerCase() as keyof typeof imageFormats];
}

export async function stageCardFile(
  media: CardMediaServices,
  target: string,
  selectedPath: string,
  signal: AbortSignal,
) {
  if (!media.fileUploads || !isAbsolute(selectedPath)) throw new Error('无法读取所选文件');
  const info = await stat(selectedPath);
  if (!info.isFile()) throw new Error('请选择文件');
  const name = basename(selectedPath);
  const mediaType = typeForPath(name);
  const data = createReadStream(selectedPath, { signal });
  const params = { sessionId: target, data, signal, name };
  try {
    const receipt = mediaType
      ? await media.fileUploads.uploadImageStream({ ...params, mediaType })
      : await media.fileUploads.uploadStream(params);
    return { receiptId: receipt.receiptId, name };
  } finally {
    data.destroy();
  }
}

export async function loadCardImage(
  media: CardMediaServices,
  source: string,
  cwd: string | undefined,
  signal: AbortSignal,
) {
  if (!media.fs || !media.maxImageBytes || !source || source.includes('\0')) return undefined;
  let file: string;
  try {
    file = source.toLowerCase().startsWith('file:') ? fileURLToPath(source) : decodeURIComponent(source);
  } catch {
    return undefined;
  }
  if (!isAbsolute(file)) {
    if (!cwd || /^[a-z][a-z\d+.-]*:/i.test(file)) return undefined;
    file = resolve(cwd, file);
  }
  const mediaType = typeForPath(file);
  if (!mediaType) return undefined;
  const target = await media.fs.resolve(file, { signal });
  const bytes = await media.fs.readBytes(target, signal, media.maxImageBytes);
  return { mediaType, data: Buffer.from(bytes).toString('base64') };
}
