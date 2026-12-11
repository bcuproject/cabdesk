// Gives WhatsApp Web's page a way to hand a new message to the app, and to run an AI phone call. Nothing else.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
// AI phone calls (caller.js) also use it to talk to TaxiDesk, through the app, which holds the backup key.
contextBridge.exposeInMainWorld('cabdesk', {
  push: (msg) => ipcRenderer.send('cabdesk:incoming', msg),
  call: (action, body) => ipcRenderer.invoke('cabdesk:call', String(action), body),
  log: (m) => ipcRenderer.send('cabdesk:log', String(m)),
});
