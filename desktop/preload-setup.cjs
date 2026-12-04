'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('backup', {
  status: () => ipcRenderer.invoke('backup:status'),
  setKey: (key) => ipcRenderer.invoke('backup:key', key),
  showWhatsApp: () => ipcRenderer.send('backup:show-wa'),
  quit: () => ipcRenderer.send('backup:quit'),
});
