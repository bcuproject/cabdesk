// "Send on WhatsApp" links in the office screens (wa.me/<number>?text=...). Inside the Windows app these are sent
// from the app's own WhatsApp tab instead of opening WhatsApp Desktop or the browser. No Electron here, so it can be
// tested on its own.
'use strict';

/** The number and text of a WhatsApp send link, or null if the link isn't one we can send straight away. */
function parseWaLink(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  let to = '';
  if (u.hostname === 'wa.me') { try { to = decodeURIComponent(u.pathname).replace(/^\/+|\/+$/g, ''); } catch { return null; } }
  else if (u.hostname === 'api.whatsapp.com' && u.pathname === '/send') to = u.searchParams.get('phone') || '';
  else return null;
  to = to.replace(/[\s+()-]/g, '');
  const text = (u.searchParams.get('text') || '').trim();
  if (!/^\d{8,15}$/.test(to) || !text) return null;   // no number (pick a contact) or nothing to send: open it as before
  return { to, text: text.slice(0, 4000) };
}

/**
 * Sends one link's message through WhatsApp Web, or says it couldn't.
 * The same message to the same number is ignored for 30 seconds, so a double click sends once.
 * @returns {Promise<{state: 'sent'|'failed'|'unknown'|'offline'|'duplicate', error?: string}>}
 */
function makeLinkSender(wa, now = () => Date.now()) {
  const recent = new Map();
  return async function sendLink({ to, text }) {
    const key = `${to}\n${text}`, t = now();
    for (const [k, at] of recent) if (t - at > 30_000) recent.delete(k);
    if (recent.has(key)) return { state: 'duplicate' };
    const me = await wa.ready();
    if (!me.ready) return { state: 'offline' };
    recent.set(key, t);
    try {
      const r = await wa.send(to, text);
      if (r.state === 'failed') recent.delete(key);   // nothing went out, so trying again is fine
      return r;
    } catch (e) {
      return { state: 'unknown', error: `Send outcome is uncertain: ${e.message}` };
    }
  };
}

module.exports = { parseWaLink, makeLinkSender };
