'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cardBridge', {
  sessions: (focus, selection) => ipcRenderer.invoke('dsh-card:sessions', focus, selection),
  selectSession: (sessionId) => ipcRenderer.invoke('dsh-card:select-session', sessionId),
  outcome: (session, outcome) => ipcRenderer.invoke('dsh-card:outcome', session, outcome),
  checkFiles: (body) => ipcRenderer.invoke('dsh-card:check-files', body),
  history: (session) => ipcRenderer.invoke('dsh-card:history', session),
  subagent: (session, child) => ipcRenderer.invoke('dsh-card:subagent', session, child),
  state: (session, since) => ipcRenderer.invoke('dsh-card:state', session, since),
  progress: (since) => ipcRenderer.invoke('dsh-card:progress', since),
  setProgressList: (open) => ipcRenderer.invoke('dsh-card:progress-list', open),
  setExpanded: (expanded) => ipcRenderer.invoke('dsh-card:expand', expanded),
  readOutcome: (body) => ipcRenderer.invoke('dsh-card:read-outcome', body),
  newSession: (sessionId) => ipcRenderer.invoke('dsh-card:new-session', sessionId),
  pickFiles: (sessionId) => ipcRenderer.invoke('dsh-card:pick-files', sessionId),
  image: (query) => ipcRenderer.invoke('dsh-card:image', query),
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
