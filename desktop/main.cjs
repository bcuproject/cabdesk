// TaxiDesk for Windows: one window with two tabs.
//   Office    the normal TaxiDesk web app (https://cabdesk.im-tech.uk/)
//   WhatsApp  WhatsApp Web, signed in by QR with the firm's SECOND (backup) number
// In the background it is the WhatsApp backup: when a message can't go out on the Meta line, TaxiDesk queues it and
// this app sends it through WhatsApp Web, and passes replies back (relay.cjs). "Send on WhatsApp" buttons in the
// office screens also send from the WhatsApp tab (walink.cjs). The owner links the two with
// "Connect this PC" in Settings, which hands the app the firm's backup key; nobody copies a key by hand.
// WA-JS (Apache-2.0, github.com/wppconnect-team/wa-js) is loaded into WhatsApp Web to read and send messages, and to
// answer calls with TaxiDesk's AI when the firm has that switched on (caller.js).
'use strict';
const { app, BaseWindow, BrowserWindow, WebContentsView, ipcMain, safeStorage, shell, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { Relay } = require('./relay.cjs');
const { Store } = require('./store.cjs');
const { parseWaLink, makeLinkSender } = require('./walink.cjs');
const { GroupPoster, GROUP_ID } = require('./groups.cjs');
const { LiveEar } = require('./fishlive.cjs');

// The app was called CabDesk before. Keep using its old data folder so the office sign-in, the WhatsApp
// backup sign-in and any messages waiting to be passed on survive the rename.
app.setPath('userData', path.join(app.getPath('appData'), 'CabDesk'));
// The AI's voice is played into calls without anyone clicking first
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const OFFICE_URL = process.env.CABDESK_URL || 'https://cabdesk.im-tech.uk/';
const OFFICE_ORIGIN = new URL(OFFICE_URL).origin;
// GitHub Pages can send the office address on to the firm's own domain (e.g. a custom domain set on the GitHub
// account). That redirect comes from the server we load, so the page it lands on is TaxiDesk too.
// TaxiDesk's own addresses, now and before the move to cabdesk.im-tech.uk, with the folder its pages are in
const KNOWN_OFFICES = [['https://cabdesk.im-tech.uk', ''], ['https://bcuproject.github.io', '/cabdesk']];
const officeOrigins = new Set([OFFICE_ORIGIN, ...KNOWN_OFFICES.map(([o]) => o)]);
const isOfficeUrl = (url) => { try { return officeOrigins.has(new URL(url).origin); } catch { return false; } };
const STORAGE_ORIGIN = 'https://dbytafxjoxwvwpnhykrr.supabase.co';   // photos and files from the WhatsApp log
const WA_URL = 'https://web.whatsapp.com/';
const WA_JS = path.join(__dirname, 'node_modules', '@wppconnect', 'wa-js', 'dist', 'wppconnect-wa.js');
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const BAR = 44, EVERY_MS = 15_000;

let win, bar, office, wa, store, relay, poster, groupWin, current = 'office', quitting = false;
const log = (m) => console.log(new Date().toISOString(), m);

if (!app.requestSingleInstanceLock()) app.quit();   // two copies would fight over the same WhatsApp session

// ---------- WhatsApp Web ----------
const run = (js) => (wa && !wa.webContents.isDestroyed() ? wa.webContents.executeJavaScript(js, true) : Promise.reject(new Error('WhatsApp closed')));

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
  // The groups this number is in, by name
  async groups() {
    const list = await run(`WPP.group.getAllGroups().then((all) => all.filter(Boolean).map((c) => ({ id: c.id._serialized, name: String(c.formattedTitle || c.name || '') })))`);
    return list.filter((g) => GROUP_ID.test(g.id) && g.name).sort((a, b) => a.name.localeCompare(b.name));
  },
  async sendGroup(id, body) {
    if (!GROUP_ID.test(id)) return { state: 'failed', error: 'not a group' };
    if (!await run(`WPP.group.iAmMember(${JSON.stringify(id)})`)) return { state: 'failed', error: 'this number is not in the group any more' };
    const r = await run(`WPP.chat.sendTextMessage(${JSON.stringify(id)}, ${JSON.stringify(body)}, { waitForAck: true }).then((m) => ({ ack: m.ack }))`);
    return r && r.ack >= 1 ? { state: 'sent' } : { state: 'unknown', error: 'WhatsApp did not confirm the post; check the group' };
  },
  // Saves (or renames) a WhatsApp contact; syncAddressBook also puts it in the phone's contacts.
  async saveContact(phone, name) {
    if (!/^\d{8,15}$/.test(phone)) return 'not on whatsapp';
    const id = await run(`WPP.contact.queryExists(${JSON.stringify(phone + '@c.us')}).then((r) => r ? r.wid._serialized : '')`);
    if (!id) return 'not on whatsapp';
    await run(`WPP.contact.save(${JSON.stringify(id)}, ${JSON.stringify(String(name).slice(0, 60))}, { syncAddressBook: true }).then(() => true)`);
    return 'saved';
  },
};

async function inject() {
  if (!wa.webContents.getURL().startsWith(WA_URL)) return;   // an error page, not WhatsApp
  try {
    await run(fs.readFileSync(WA_JS, 'utf8'));
    const observer = fs.readFileSync(path.join(__dirname, 'observer.js'), 'utf8') + '\n;' + fs.readFileSync(path.join(__dirname, 'caller.js'), 'utf8');
    // Keep waiting through errors (WhatsApp Web reloads itself after the QR scan); stop only when the page is gone.
    const page = wa.webContents;
    const t = setInterval(async () => {
      if (page.isDestroyed()) { clearInterval(t); return; }
      let ready = false;
      try { ready = await run('Boolean(window.WPP?.isReady && WPP.conn.isAuthenticated())'); } catch { /* not ready yet */ }
      if (!ready) return;
      clearInterval(t);
      // if this fails, messages and calls wouldn't be picked up: say so, and try again in a moment
      try { await run(observer); log('WhatsApp Web ready (messages and AI calls are being watched)'); }
      catch (err) { log(`could not start watching WhatsApp: ${err.message}; trying again`); setTimeout(inject, 5000); }
    }, 2000);
  } catch (e) { log(`could not load WA-JS: ${e.message}`); }
}

ipcMain.on('cabdesk:incoming', (e, msg) => {
  if (!wa || e.sender !== wa.webContents || !e.senderFrame?.url.startsWith(WA_URL)) return;   // only from WhatsApp Web itself
  relay?.receive(msg);
  if (relay?.key) relay.tick();   // pass it on now, not at the next 15 s check
});

// AI phone calls (caller.js): the page asks, the app passes it on to TaxiDesk with the backup key.
const CALL_ACTIONS = new Set(['call_start', 'call_turn', 'call_end', 'call_seen']);
ipcMain.handle('cabdesk:call', async (e, action, body) => {
  if (!wa || e.sender !== wa.webContents || !e.senderFrame?.url.startsWith(WA_URL)) throw new Error('not allowed');
  if (action === 'config') return relay?.key ? relay.calls : { on: false };
  if (!CALL_ACTIONS.has(action) || !relay?.key) throw new Error('not allowed');
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  if (JSON.stringify(b).length > 4_500_000) throw new Error('too big');
  const id = String(b.call_id || '');
  const tell = (name, data) => { if (wa && !wa.webContents.isDestroyed()) wa.webContents.send(`cabdesk:${name}`, { id, ...data }); };
  if (action === 'call_start') {
    // live: true asks TaxiDesk for a single-use Fish token, so the caller's voice streams straight to Fish from here
    const r = await relay.call(action, { ...b, live: true });
    const token = r.asr_token;
    delete r.asr_token;
    if (r.answer && typeof token === 'string' && token.startsWith('ek-fish-')) {
      ears.get(id)?.close();
      ears.set(id, new LiveEar({ token, greeting: r.text, terms: Array.isArray(r.terms) ? r.terms : [],
        onTurn: (text) => tell('heard', { text }), onBargeIn: () => tell('bargein', {}),
        onClose: (why) => { if (ears.get(id)?.closed) { ears.delete(id); tell('earclosed', { why }); } } }));
      r.live = true;
    }
    return r;
  }
  if (action === 'call_end') { ears.get(id)?.close(); ears.delete(id); }
  // the answer's speech is passed to the call as it arrives, while TaxiDesk is still sending it
  if (action === 'call_turn' && b.stream === true) return relay.callStream(action, b, (pcm) => tell('speech', { pcm }));
  return relay.call(action, b);
});
const ears = new Map();   // call id -> live transcription (fishlive.cjs)
ipcMain.on('cabdesk:callaudio', (e, id, pcm) => {
  if (!wa || e.sender !== wa.webContents) return;
  const ear = ears.get(String(id));
  if (ear && pcm && pcm.byteLength && pcm.byteLength <= 64_000) ear.audio(pcm);
});
ipcMain.on('cabdesk:speaking', (e, id, on, text) => {
  if (!wa || e.sender !== wa.webContents) return;
  const ear = ears.get(String(id));
  if (!ear) return;
  ear.agentSpeaking(!!on);
  if (!on && text) ear.said(String(text).slice(0, 2000));
});
ipcMain.on('cabdesk:log', (e, m) => { if (wa && e.sender === wa.webContents) log(`WhatsApp tab: ${String(m).slice(0, 300)}`); });

// ---------- window and tabs ----------
function layout() {
  const { width, height } = win.getContentBounds();
  bar.setBounds({ x: 0, y: 0, width, height: BAR });
  for (const [name, v] of [['office', office], ['whatsapp', wa]]) {
    v.setBounds({ x: 0, y: BAR, width, height: Math.max(0, height - BAR) });
    v.setVisible(name === current);
  }
}
function show(tab) {
  current = tab === 'whatsapp' ? 'whatsapp' : 'office';
  layout();
  (current === 'office' ? office : wa).webContents.focus();
}

// "Send on WhatsApp" in the office screens: sent from this app's WhatsApp tab, not a new WhatsApp window.
// If the tab isn't signed in it says so; it never opens WhatsApp Desktop or the browser instead.
let sendLink;
async function sendWaLink(link, url) {
  const r = await sendLink(link).catch((e) => ({ state: 'unknown', error: e.message }));
  if (r.state === 'duplicate') return;
  if (r.state === 'offline') {
    // Never open another WhatsApp: say why it can't send, and take them to the tab to scan the QR code.
    const { response } = await dialog.showMessageBox(win, { type: 'warning', title: 'TaxiDesk', buttons: ['Show WhatsApp tab', 'Cancel'],
      defaultId: 0, cancelId: 1, message: `Not sent to +${link.to}.`,
      detail: "TaxiDesk's WhatsApp tab isn't signed in yet. Open it, scan the QR code with the office phone, wait for your chats to load, then press Send on WhatsApp again." });
    if (response === 0) show('whatsapp');
    return;
  }
  const box = r.state === 'sent'
    ? { type: 'info', message: `Sent on WhatsApp to +${link.to}.` }
    : r.state === 'failed'
    ? { type: 'warning', message: `Not sent to +${link.to}.`, detail: r.error || '' }
    : { type: 'warning', message: `Not sure it was sent to +${link.to}.`, detail: 'Check the chat in the WhatsApp tab before sending it again.' };
  if (win && !win.isDestroyed()) dialog.showMessageBox(win, { ...box, title: 'TaxiDesk', buttons: ['OK'] });
}
function openLink(view, url) {
  const link = view === office && parseWaLink(url);
  if (link) sendWaLink(link, url);
  else if (url.startsWith('https://')) shell.openExternal(url);
}

// Links: TaxiDesk's own pages and its file links stay in the app; anything else opens in the normal browser.
function guardLinks(view, isHome) {
  view.webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank' || isOfficeUrl(url) || url.startsWith(STORAGE_ORIGIN)) {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true } } };
    }
    openLink(view, url);
    return { action: 'deny' };
  });
  view.webContents.on('will-navigate', (e, url) => {
    if (!isHome(url)) { e.preventDefault(); openLink(view, url); }
  });
}

function open() {
  win = new BaseWindow({ width: 1300, height: 860, title: `TaxiDesk ${app.getVersion()}`, autoHideMenuBar: true });
  bar = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload-bar.cjs'), contextIsolation: true, sandbox: true } });
  office = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload-office.cjs'), partition: 'persist:office',
    contextIsolation: true, sandbox: true } });
  wa = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload-wa.cjs'), partition: 'persist:whatsapp',
    contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  for (const v of [bar, office, wa]) win.contentView.addChildView(v);
  bar.webContents.on('will-navigate', (e) => e.preventDefault());
  bar.webContents.loadFile(path.join(__dirname, 'bar.html'));

  guardLinks(office, isOfficeUrl);
  // only redirects while loading our own address count (not ones the page itself starts later)
  let loadingHome = true;
  office.webContents.on('did-redirect-navigation', (e, oldUrl, _inPlace, oldMain) => {
    const url = e.url ?? oldUrl, main = e.isMainFrame ?? oldMain;
    if (loadingHome && main && /^https?:\/\//.test(url)) {
      const u = new URL(url);
      officeOrigins.add(u.origin); officePaths.set(u.origin, u.pathname.replace(/\/[^/]*$/, ''));   // e.g. moved to its own domain
      log(`office page moved to ${u.origin}${u.pathname}`);
    }
  });
  office.webContents.on('did-navigate', () => { loadingHome = false; });
  office.webContents.loadURL(OFFICE_URL);

  wa.webContents.setUserAgent(CHROME_UA);
  guardLinks(wa, (url) => url.startsWith(WA_URL));
  wa.webContents.on('did-finish-load', inject);
  wa.webContents.on('did-fail-load', (_e, code, _d, _u, main) => {
    if (main && code !== -3) setTimeout(() => { if (!wa.webContents.isDestroyed()) wa.webContents.loadURL(WA_URL); }, 30_000);
  });
  wa.webContents.loadURL(WA_URL);

  win.on('resize', layout);
  win.on('close', (e) => {
    if (quitting || !(relay.key || store.groupKey)) return;
    const n = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Keep running', 'Quit'], defaultId: 0, cancelId: 0,
      message: 'Quit TaxiDesk?', detail: 'While TaxiDesk is closed, the WhatsApp backup on this PC stops sending and receiving, and jobs are not posted to your WhatsApp group.' });
    if (n === 0) { e.preventDefault(); win.minimize(); } else quitting = true;
  });
  layout();
}

// ---------- what each part of the window may ask for ----------
const fromBar = (e) => bar && e.sender === bar.webContents;
// Only the TaxiDesk office page itself (our own address, in the office view) can connect the backup.
// Says why not, so a refusal can be told apart from a fault.
// The folder the office pages live in, per address (a redirect to a new domain can move them, e.g. /cabdesk -> /)
const officePaths = new Map([...KNOWN_OFFICES, [OFFICE_ORIGIN, new URL(OFFICE_URL).pathname.replace(/\/$/, '')]]);
function officeRefusal(e) {
  if (!office || e.sender !== office.webContents) return 'not from the TaxiDesk office tab';
  let url = '';
  try { url = e.senderFrame?.url || e.sender.getURL(); } catch { url = e.sender.getURL(); }
  let u;
  try { u = new URL(url); } catch { return `not allowed from ${url.slice(0, 80) || 'an empty page'}`; }
  const root = officePaths.get(u.origin) ?? null;
  if (!officeOrigins.has(u.origin) || root === null || !(u.pathname === root || u.pathname.startsWith(`${root}/`))) return `not allowed from ${u.origin}${u.pathname}`.slice(0, 120);
  return '';
}
const fromOffice = (e) => officeRefusal(e) === '';
const mustBeOffice = (e) => { const why = officeRefusal(e); if (why) { log(`office request refused: ${why}`); throw new Error(why); } };

async function status() {
  const me = await whatsapp.ready();
  const listening = me.ready ? await run('Boolean(window.__cabdeskCaller)').catch(() => false) : false;   // caller.js is running
  return { ...me, listening, connected: !!relay.key, waiting: store.incoming.length, tab: current, ...relay.status, aiCalls: !!(relay.key && relay.calls.on),
    jobGroup: { on: !!(store.groupKey && store.group && poster.status.on), error: store.groupKey ? poster.status.error : '' } };
}
ipcMain.handle('bar:status', (e) => { if (!fromBar(e)) throw new Error('not allowed'); return status(); });
ipcMain.on('bar:show', (e, tab) => { if (fromBar(e)) show(tab); });


// The Job group window (group.html): the key, and which group new jobs are posted to (groups.cjs)
ipcMain.on('bar:group', (e) => {
  if (!fromBar(e)) return;
  if (groupWin && !groupWin.isDestroyed()) { groupWin.focus(); return; }
  groupWin = new BrowserWindow({ parent: win, modal: true, width: 520, height: 430, resizable: false, minimizable: false, autoHideMenuBar: true, title: 'Job group',
    webPreferences: { preload: path.join(__dirname, 'preload-group.cjs'), contextIsolation: true, sandbox: true } });
  groupWin.webContents.on('will-navigate', (ev) => ev.preventDefault());
  groupWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  groupWin.loadFile(path.join(__dirname, 'group.html'));
});
const mustBeGroup = (e) => { if (!groupWin || groupWin.isDestroyed() || e.sender !== groupWin.webContents) throw new Error('not allowed'); };
ipcMain.handle('group:state', async (e) => {
  mustBeGroup(e);
  const me = await whatsapp.ready();
  const groups = me.ready && store.groupKey ? await whatsapp.groups().catch((err) => { log(`groups not read: ${err.message}`); return []; }) : [];
  return { ...me, key: !!store.groupKey, group: store.group, groups, on: poster.status.on, error: store.groupKey ? poster.status.error : '' };
});
ipcMain.handle('group:key', (e, key) => { mustBeGroup(e); return poster.setKey(key); });
ipcMain.handle('group:choose', async (e, id) => { mustBeGroup(e); return poster.setGroup((await whatsapp.groups()).find((g) => g.id === id)); });
ipcMain.handle('group:forget', (e) => { mustBeGroup(e); poster.forget(); });

ipcMain.handle('office:status', (e) => { mustBeOffice(e); return status(); });
ipcMain.handle('office:connect', async (e, key) => {
  mustBeOffice(e);
  if (!/^[0-9a-f]{64}$/.test(String(key))) throw new Error('That is not a backup key.');
  store.key = key; relay.key = key; store.save();
  const r = await relay.call('hello', await whatsapp.ready());
  relay.status.company = r.company || '';
  relay.tick();
  return status();
});
ipcMain.handle('office:disconnect', (e) => {
  mustBeOffice(e);
  store.key = ''; relay.key = ''; store.save();
  return true;
});
ipcMain.on('office:show-whatsapp', (e) => { if (fromOffice(e)) show('whatsapp'); });

// ---------- start ----------
app.whenReady().then(() => {
  store = new Store(path.join(app.getPath('userData'), 'backup.enc'), safeStorage);
  relay = new Relay({ key: store.key, wa: whatsapp, store, log });
  poster = new GroupPoster({ wa: whatsapp, store, log });
  sendLink = makeLinkSender(whatsapp);
  open();
  setInterval(() => { if (relay.key) relay.tick(); poster.tick(); }, EVERY_MS);
});
app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } });
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => app.quit());
