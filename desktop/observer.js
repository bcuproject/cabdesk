// Runs inside WhatsApp Web after WA-JS is loaded. Passes new one-to-one messages (text, voice notes, photos) to the app.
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
  // A photo as base64 JPEG, at most 1600 px on its longest side. '' if it can't be read.
  async function shrink(id) {
    try {
      const bmp = await createImageBitmap(await WPP.chat.downloadMedia(id));
      const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const url = c.toDataURL('image/jpeg', 0.85);
      return url.slice(url.indexOf(',') + 1);
    } catch { return ''; }
  }
  // A voice note as base64, with its type ('' if it can't be read, or is over 3 MB: those wait for the office)
  async function voice(id) {
    try {
      const blob = await WPP.chat.downloadMedia(id);
      if (!blob || blob.size > 3 * 1024 * 1024) return null;
      const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsDataURL(blob); });
      return { audio: url.slice(url.indexOf(',') + 1), mime: (blob.type || 'audio/ogg').split(';')[0] };
    } catch { return null; }
  }
  WPP.on('chat.new_message', async (m) => {
    try {
      if (m.id?.fromMe || m.isViewOnce || m.isGroupMsg || m.isStatusV3) return;
      if (!['chat', 'ptt', 'audio', 'image'].includes(m.type)) return;
      const from = await phoneOf(serial(m.from));
      if (!from) return;   // a hidden number we can't match to a driver or customer
      const kind = m.type === 'chat' ? 'text' : m.type === 'image' ? 'image' : 'audio';
      // Photos (e.g. a boarding card) go to TaxiDesk as a smaller JPEG, so they travel quickly
      const image = kind === 'image' ? await shrink(serial(m.id)) : '';
      // Voice notes go too, so TaxiDesk can read them (when the firm has that switched on)
      const spoken = kind === 'audio' ? await voice(serial(m.id)) : null;
      window.cabdesk.push({
        id: serial(m.id), from, name: String(m.notifyName || ''),
        text: kind === 'text' ? String(m.body || '').slice(0, 4000) : kind === 'image' ? String(m.caption || '').slice(0, 1000) : '',
        kind, ...(image ? { image } : {}), ...(spoken ? spoken : {}),
        // a swipe-reply: which of our messages it answers (TaxiDesk matches it to the quote or question it sent)
        ...(m.quotedStanzaID ? { quoted: String(m.quotedStanzaID) } : {}),
      });
    } catch { /* one bad message must not stop the rest */ }
  });
})();
