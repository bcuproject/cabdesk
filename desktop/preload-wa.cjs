// Gives WhatsApp Web's page a way to hand a new message to the app, and to run an AI phone call. Nothing else.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
// AI phone calls (caller.js) also use it to talk to TaxiDesk, through the app, which holds the backup key.
contextBridge.exposeInMainWorld('cabdesk', {
  push: (msg) => ipcRenderer.send('cabdesk:incoming', msg),
  call: (action, body) => ipcRenderer.invoke('cabdesk:call', String(action), body),
  log: (m) => ipcRenderer.send('cabdesk:log', String(m)),
  // the caller's voice for live transcription, and whether the AI is talking (with what it said)
  audio: (id, pcm) => ipcRenderer.send('cabdesk:callaudio', String(id), pcm),
  speaking: (id, on, text) => ipcRenderer.send('cabdesk:speaking', String(id), !!on, String(text || '')),
  // what the app tells the call: heard (what the caller said), bargein, earclosed, speech (the AI's voice as it arrives)
  on: (name, cb) => {
    if (!['heard', 'bargein', 'earclosed', 'speech'].includes(name)) return;
    ipcRenderer.on(`cabdesk:${name}`, (_e, data) => cb(data));
  },
});
