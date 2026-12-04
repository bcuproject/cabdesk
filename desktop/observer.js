// Runs inside WhatsApp Web after WA-JS is loaded. Passes new one-to-one messages to the app.
// Groups, statuses, channels, view-once media and our own messages are ignored.
(() => {
  if (window.__cabdeskObserver) return;
  window.__cabdeskObserver = true;
  const serial = (v) => (typeof v === 'string' ? v : v?._serialized ?? '');
  const digits = (wid) => (/^\d{8,15}@c\.us$/.test(wid) ? wid.split('@')[0] : '');
  async function phoneOf(wid) {
    if (digits(wid)) return digits(wid);
    if (!/@lid$/.test(wid)) return '';
    try { return digits(serial((await WPP.contact.getPnLidEntry(wid))?.phoneNumber)); } catch { return ''; }
  }
  WPP.on('chat.new_message', async (m) => {
    try {
      if (m.id?.fromMe || m.isViewOnce || m.isGroupMsg || m.isStatusV3) return;
      if (!['chat', 'ptt', 'audio'].includes(m.type)) return;
      const from = await phoneOf(serial(m.from));
      if (!from) return;   // a hidden number we can't match to a driver or customer
      window.cabdesk.push({
        id: serial(m.id), from, name: String(m.notifyName || ''),
        text: m.type === 'chat' ? String(m.body || '').slice(0, 4000) : '',
        kind: m.type === 'chat' ? 'text' : 'audio',
      });
    } catch { /* one bad message must not stop the rest */ }
  });
})();
