// Lets the TaxiDesk office page (Settings > WhatsApp desktop backup) connect this PC as the firm's backup.
// The app itself checks every call comes from the TaxiDesk page, so other sites get nothing from this.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('cabdeskDesktop', {
  status: () => ipcRenderer.invoke('office:status'),
  connect: (key) => ipcRenderer.invoke('office:connect', key),
  disconnect: () => ipcRenderer.invoke('office:disconnect'),
  groups: () => ipcRenderer.invoke('office:groups'),   // the groups this WhatsApp is in, to pick the drivers' one
  showWhatsApp: () => ipcRenderer.send('office:show-whatsapp'),
});
