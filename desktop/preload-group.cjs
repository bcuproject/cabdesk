'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('group', {
  state: () => ipcRenderer.invoke('group:state'),
  key: (key) => ipcRenderer.invoke('group:key', key),
  choose: (id) => ipcRenderer.invoke('group:choose', id),
  forget: () => ipcRenderer.invoke('group:forget'),
});
