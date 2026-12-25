'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const channels = ['state', 'playlist', 'toast', 'panel'];
contextBridge.exposeInMainWorld('player', {
  cmd: (name, ...args) => ipcRenderer.invoke('cmd', name, ...args),
  on: (channel, fn) => { if (channels.includes(channel)) ipcRenderer.on(channel, (_e, data) => fn(data)); },
  pathOf: (file) => webUtils.getPathForFile(file),
});
