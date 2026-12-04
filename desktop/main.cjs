// CabDesk WhatsApp Backup: an Electron app for the office PC. One window is WhatsApp Web (signed in by QR with the
// firm's SECOND number); the other shows status and takes the backup key from CabDesk Settings.
// WA-JS (Apache-2.0, github.com/wppconnect-team/wa-js) is loaded into WhatsApp Web to read and send messages.
'use strict';
const { app, BrowserWindow, ipcMain, safeStorage, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { Relay } = require('./relay.cjs');
const { Store } = require('./store.cjs');

const WA_URL = 'https://web.whatsapp.com/';
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const EVERY_MS = 15_000;

let wa, panel, store, relay, quitting = false;
const log = (m) => console.log(new Date().toISOString(), m);

if (!app.requestSingleInstanceLock()) app.quit();   // two copies would fight over the same WhatsApp session

// ---------- WhatsApp Web ----------
const run = (js) => (wa && !wa.isDestroyed() ? wa.webContents.executeJavaScript(js, true) : Promise.reject(new Error('WhatsApp window closed')));

const whatsapp = {
  async ready() {
    try {
      const ok = await run('Boolean(window.WPP?.isReady && WPP.conn.isAuthenticated())');
      if (!ok) return { ready: false, number: null };
      const me = await run('WPP.conn.getMyUserId()?._serialized || ""');
      return { ready: true, number: /^\d{8,15}@c\.us$/.test(me) ? me.split('@')[0] : null };
    } catch { return { ready: false, number: null }; }
  },
  async send(to, body) {
    if (!/^\d{8,15}$/.test(to)) return { state: 'failed', error: 'not a valid number' };
    const exists = await run(`WPP.contact.queryExists(${JSON.stringify(to + '@c.us')}).then((r) => r ? r.wid._serialized : '')`);
    if (!exists) return { state: 'failed', error: 'this number is not on WhatsApp' };
    // Waits for WhatsApp's own acknowledgement. Anything uncertain is reported as "unknown" and never sent again.
    const r = await run(`WPP.chat.sendTextMessage(${JSON.stringify(exists)}, ${JSON.stringify(body)}, { createChat: true, waitForAck: true })
      .then((m) => ({ id: m.id, ack: m.ack }))`);
    return r && r.ack >= 1 ? { state: 'sent', providerId: String(r.id) } : { state: 'unknown', error: 'WhatsApp did not confirm the send; check the chat before resending' };
  },
};

function openWhatsApp() {
  wa = new BrowserWindow({ width: 1100, height: 800, title: 'WhatsApp (CabDesk backup)', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload-wa.cjs'), partition: 'persist:whatsapp', contextIsolation: true,
      nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  wa.webContents.setUserAgent(CHROME_UA);
  wa.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) shell.openExternal(url); return { action: 'deny' }; });
  wa.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(WA_URL)) e.preventDefault(); });
  wa.webContents.on('did-finish-load', inject);
  wa.webContents.on('did-fail-load', (_e, code, _d, url, main) => { if (main && code !== -3) setTimeout(() => { if (!wa.isDestroyed()) wa.loadURL(WA_URL); }, 30_000); });
  wa.on('close', (e) => { if (!quitting) { e.preventDefault(); wa.minimize(); } });   // minimise, never close by accident
  wa.loadURL(WA_URL);
}

const WA_JS = path.join(__dirname, 'node_modules', '@wppconnect', 'wa-js', 'dist', 'wppconnect-wa.js');

async function inject() {
  if (!wa.webContents.getURL().startsWith(WA_URL)) return;   // an error page, not WhatsApp: it retries on reload
  try {
    await run(fs.readFileSync(WA_JS, 'utf8'));
    const observer = fs.readFileSync(path.join(__dirname, 'observer.js'), 'utf8');
    const t = setInterval(async () => {
      try {
        if (await run('Boolean(window.WPP?.isReady)')) { clearInterval(t); await run(observer); log('WhatsApp Web ready'); }
      } catch { clearInterval(t); }
    }, 2000);
  } catch (e) { log(`could not load WA-JS: ${e.message}`); }
}

ipcMain.on('cabdesk:incoming', (e, msg) => {
  if (!wa || e.sender !== wa.webContents || !e.senderFrame?.url.startsWith(WA_URL)) return;   // only from WhatsApp Web itself
  relay?.receive(msg);
});

// ---------- status window ----------
function openPanel() {
  if (panel && !panel.isDestroyed()) { panel.show(); panel.focus(); return; }
  panel = new BrowserWindow({ width: 620, height: 560, title: 'CabDesk WhatsApp Backup', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload-setup.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  panel.webContents.on('will-navigate', (e) => e.preventDefault());
  panel.on('close', (e) => { if (!quitting) { e.preventDefault(); panel.hide(); } });
  panel.loadFile(path.join(__dirname, 'setup.html'));
}
const fromPanel = (e) => panel && e.sender === panel.webContents;

ipcMain.handle('backup:status', async (e) => {
  if (!fromPanel(e)) throw new Error('not allowed');
  const me = await whatsapp.ready();
  return { ...me, hasKey: !!store.key, waiting: store.incoming.length, ...relay.status };
});
ipcMain.handle('backup:key', async (e, key) => {
  if (!fromPanel(e)) throw new Error('not allowed');
  if (!/^[0-9a-f]{64}$/.test(String(key))) throw new Error('That is not a backup key. Copy the whole key from CabDesk Settings.');
  store.key = key; relay.key = key; store.save();
  const r = await relay.call('hello', { ready: false });
  relay.status.company = r.company || '';
  return true;
});
ipcMain.on('backup:show-wa', (e) => { if (fromPanel(e)) { wa.show(); wa.restore(); wa.focus(); } });
ipcMain.on('backup:quit', (e) => { if (fromPanel(e)) { quitting = true; app.quit(); } });

// ---------- start ----------
app.whenReady().then(() => {
  store = new Store(path.join(app.getPath('userData'), 'backup.enc'), safeStorage);
  relay = new Relay({ key: store.key, wa: whatsapp, store, log });
  openWhatsApp();
  openPanel();
  setInterval(() => { if (relay.key) relay.tick(); }, EVERY_MS);
});
app.on('second-instance', openPanel);
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => app.quit());
