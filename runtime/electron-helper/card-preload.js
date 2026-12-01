'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cardBridge', {
  sessions: (focus) => ipcRenderer.invoke('dsh-card:sessions', focus),
  history: (session) => ipcRenderer.invoke('dsh-card:history', session),
  state: (session, since) => ipcRenderer.invoke('dsh-card:state', session, since),
  progress: (since) => ipcRenderer.invoke('dsh-card:progress', since),
  setProgressList: (open) => ipcRenderer.invoke('dsh-card:progress-list', open),
  setExpanded: (expanded) => ipcRenderer.invoke('dsh-card:expand', expanded),
  send: (message) => ipcRenderer.invoke('dsh-card:send', message),
  model: (session) => ipcRenderer.invoke('dsh-card:model', session),
  models: () => ipcRenderer.invoke('dsh-card:models'),
  selectModel: (selection) => ipcRenderer.invoke('dsh-card:select-model', selection),
  dismiss: () => ipcRenderer.invoke('dsh-card:dismiss'),
  setInteractive: (on) => ipcRenderer.invoke('dsh-card:interactive', Boolean(on)),
  cardDragStart: (x, y) => ipcRenderer.invoke('dsh-card:drag-start', x, y),
  cardDragMove: (x, y) => ipcRenderer.invoke('dsh-card:drag-move', x, y),
  cardDragEnd: () => ipcRenderer.invoke('dsh-card:drag-end'),
  cardResizeStart: (edge, x, y) => ipcRenderer.invoke('dsh-card:resize-start', edge, x, y),
  cardResizeMove: (x, y) => ipcRenderer.invoke('dsh-card:resize-move', x, y),
  cardResizeEnd: () => ipcRenderer.invoke('dsh-card:resize-end'),
  openHost: (target) => ipcRenderer.invoke('dsh-card:open-host', target),
  onVisibility: (listener) => {
    ipcRenderer.on('dsh-card:visibility', (_event, visible) => listener(visible));
  },
});
