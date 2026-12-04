// Gives WhatsApp Web's page one way to hand a new message to the app, and nothing else.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('cabdesk', { push: (msg) => ipcRenderer.send('cabdesk:incoming', msg) });
