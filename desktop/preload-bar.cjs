'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bar', {
  status: () => ipcRenderer.invoke('bar:status'),
  show: (tab) => ipcRenderer.send('bar:show', tab),
  group: () => ipcRenderer.send('bar:group'),
});
