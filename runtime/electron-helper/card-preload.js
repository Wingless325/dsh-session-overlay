'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

let dropped;
let pasted;

function captureDrop(event) {
  if (!event.isTrusted || !event.target?.closest?.('#composer')) return;
  if (!event.dataTransfer?.files.length) return;
  const paths = [];
  for (const file of event.dataTransfer.files) {
    const filePath = webUtils.getPathForFile(file);
    if (filePath) paths.push(filePath);
  }
  dropped = paths;
  setTimeout(() => { if (dropped === paths) dropped = undefined; }, 0);
}

function capturePaste(event) {
  if (!event.isTrusted || event.target?.id !== 'draft') return;
  const image = Array.from(event.clipboardData?.items ?? [])
    .find((item) => item.kind === 'file' && /^image\/(?:png|jpeg|gif|webp)$/.test(item.type))?.getAsFile();
  if (!image) return;
  pasted = image;
  setTimeout(() => { if (pasted === image) pasted = undefined; }, 0);
}

window.addEventListener('drop', captureDrop, true);
window.addEventListener('paste', capturePaste, true);


contextBridge.exposeInMainWorld('cardBridge', {
  sessions: (focus, selection) => ipcRenderer.invoke('dsh-card:sessions', focus, selection),
  selectSession: (sessionId) => ipcRenderer.invoke('dsh-card:select-session', sessionId),
  outcome: (session, outcome) => ipcRenderer.invoke('dsh-card:outcome', session, outcome),
  checkFiles: (body) => ipcRenderer.invoke('dsh-card:check-files', body),
  history: (session, before) => ipcRenderer.invoke('dsh-card:history', session, before),
  subagent: (session, child) => ipcRenderer.invoke('dsh-card:subagent', session, child),
  state: (session, since) => ipcRenderer.invoke('dsh-card:state', session, since),
  progress: (since) => ipcRenderer.invoke('dsh-card:progress', since),
  setProgressList: (open) => ipcRenderer.invoke('dsh-card:progress-list', open),
  followTask: (task) => ipcRenderer.invoke('dsh-card:follow-task', task),
  sessionMutes: () => ipcRenderer.invoke('dsh-card:session-mutes'),
  setSessionMute: (sessionId, muted) => ipcRenderer.invoke('dsh-card:session-mute', sessionId, muted),
  setExpanded: (expanded) => ipcRenderer.invoke('dsh-card:expand', expanded),
  readOutcome: (body) => ipcRenderer.invoke('dsh-card:read-outcome', body),
  newSession: (sessionId) => ipcRenderer.invoke('dsh-card:new-session', sessionId),
  pickFiles: (sessionId) => ipcRenderer.invoke('dsh-card:pick-files', sessionId),
  dropFiles: (sessionId) => {
    const paths = dropped;
    dropped = undefined;
    if (!paths?.length) return [{ ok: false, message: '请选择资源管理器里的文件' }];
    return ipcRenderer.invoke('dsh-card:drop-files', sessionId, paths);
  },
  pasteImage: async (sessionId) => {
    const image = pasted;
    pasted = undefined;
    if (!image) return [{ ok: false, message: '剪贴板图片不可用' }];
    if (image.size > 32 * 1024 * 1024) return [{ ok: false, message: '截图超过 32 MB，请缩小后再粘贴' }];
    return ipcRenderer.invoke('dsh-card:paste-image', sessionId, image.type, new Uint8Array(await image.arrayBuffer()));
  },
  image: (query) => ipcRenderer.invoke('dsh-card:image', query),
  copyToolError: (text) => ipcRenderer.invoke('dsh-card:copy-tool-error', text),
  queue: (session) => ipcRenderer.invoke('dsh-card:queue', session),
  withdraw: (body) => ipcRenderer.invoke('dsh-card:withdraw', body),
  send: (message) => ipcRenderer.invoke('dsh-card:send', message),
  interaction: (sessionId) => ipcRenderer.invoke('dsh-card:interaction', sessionId),
  decide: (body) => ipcRenderer.invoke('dsh-card:decide', body),
  archiveSession: (sessionId) => ipcRenderer.invoke('dsh-card:archive-session', sessionId),
  stopTurn: (sessionId) => ipcRenderer.invoke('dsh-card:stop-turn', sessionId),
  model: (session) => ipcRenderer.invoke('dsh-card:model', session),
  models: () => ipcRenderer.invoke('dsh-card:models'),
  selectModel: (selection) => ipcRenderer.invoke('dsh-card:select-model', selection),
  dismiss: () => ipcRenderer.invoke('dsh-card:dismiss'),
  setInteractive: (on) => ipcRenderer.invoke('dsh-card:interactive', Boolean(on)),
  cardDragStart: (x, y) => ipcRenderer.invoke('dsh-card:drag-start', x, y),
  cardDragMove: () => ipcRenderer.invoke('dsh-card:drag-move'),
  cardDragEnd: () => ipcRenderer.invoke('dsh-card:drag-end'),
  cardResizeStart: (edge, x, y) => ipcRenderer.invoke('dsh-card:resize-start', edge, x, y),
  cardResizeMove: (x, y) => ipcRenderer.invoke('dsh-card:resize-move', x, y),
  cardResizeEnd: () => ipcRenderer.invoke('dsh-card:resize-end'),
  openHost: (target) => ipcRenderer.invoke('dsh-card:open-host', target),
  onVisibility: (listener) => {
    ipcRenderer.on('dsh-card:visibility', (_event, state) => listener(state));
  },
});
