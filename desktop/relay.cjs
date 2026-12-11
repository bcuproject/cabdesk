// The part of the backup app that talks to TaxiDesk. No Electron here, so it can be tested on its own.
//   every 15 s, and at once when a message comes in: check in and pick up waiting messages, send them one at a time with a pause, report each result
//   incoming messages are kept (in the store, on disk) until TaxiDesk confirms it has them
'use strict';

const RELAY_URL = 'https://dbytafxjoxwvwpnhykrr.supabase.co/functions/v1/relay';
const MAX_IMAGE = 4_000_000;
const MAX_AUDIO = 4_200_000;   // characters of base64 (3 MB): about the longest voice note TaxiDesk reads   // characters of base64 (about 3 MB): photos are shrunk to well under this
const PUBLIC_KEY = 'sb_publishable_wlxqGVAE87-kp7-wi0X56w_CUVeYGMk';   // TaxiDesk's public web key (safe to ship)

class Relay {
  /**
   * @param {object} o
   * @param {string} o.key          the firm's backup key from TaxiDesk Settings
   * @param {object} o.wa           { ready(): Promise<{ready:boolean, number:string|null}>, send(to, body): Promise<{state, providerId?, error?}>,
   *                                  saveContact(phone, name): Promise<'saved'|'not on whatsapp'> }
   * @param {object} o.store        { incoming: [], saved: {}, save() }
   * @param {Function} [o.now]
   * @param {Function} [o.fetch]
   * @param {Function} [o.sleep]
   * @param {Function} [o.log]
   * @param {number} [o.gapMs]      pause between two sends (a random part is added)
   */
  constructor(o) {
    Object.assign(this, { fetch: globalThis.fetch, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), log: () => {}, gapMs: 4000, now: Date.now }, o);
    this.contactsAt = 0;
    this.busy = false;
    this.status = { company: '', online: false, sent: 0, failed: 0, received: 0, error: '' };
    this.calls = { on: false, ring_s: 10 };   // AI phone calls, as set in TaxiDesk (sent with every check-in)
  }

  async call(action, body = {}) {
    const res = await this.fetch(RELAY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: PUBLIC_KEY },
      body: JSON.stringify({ k: this.key, action, ...body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `TaxiDesk said ${res.status}`), { status: res.status });
    return data;
  }

  /** Like call(), for a reply that streams: one JSON line, then raw 16 kHz 16-bit PCM speech, handed to onPcm in
   *  pieces of whole samples as it arrives. Returns the JSON. */
  async callStream(action, body, onPcm) {
    const res = await this.fetch(RELAY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: PUBLIC_KEY },
      body: JSON.stringify({ k: this.key, action, ...body }),
    });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error || `TaxiDesk said ${res.status}`), { status: res.status });
    }
    const rd = res.body.getReader();
    let head = null, buf = new Uint8Array(0);
    const join = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
    for (;;) {
      const { value, done } = await rd.read();
      if (done) break;
      buf = join(buf, value);
      if (!head) {
        const nl = buf.indexOf(10);
        if (nl < 0) { if (buf.length > 100_000) throw new Error('bad reply from TaxiDesk'); continue; }
        head = JSON.parse(new TextDecoder().decode(buf.subarray(0, nl)));
        buf = buf.slice(nl + 1);
      }
      const whole = buf.length - (buf.length % 2);   // keep an odd byte for the next piece
      if (whole) { onPcm(buf.slice(0, whole)); buf = buf.slice(whole); }
    }
    if (!head) {   // not a stream after all (e.g. an error as JSON)
      const data = JSON.parse(new TextDecoder().decode(buf) || '{}');
      return data;
    }
    return head;
  }

  /** One round: check in, send what's waiting, pass on what came in. Never runs twice at once:
   *  a call while busy makes it go round once more straight after, so a new message isn't left for 15 s. */
  async tick() {
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try {
      do { this.again = false; await this.round(); } while (this.again);
    } finally {
      this.busy = false;
    }
  }

  async round() {
    try {
      const me = await this.wa.ready();
      await this.sendWaiting(me);
      // TaxiDesk answers a customer while taking their message in, so fetch that reply straight away
      if (await this.flushIncoming()) await this.sendWaiting(me);
      if (me.ready) await this.saveContacts();
    } catch (e) {
      this.status.online = false;
      this.status.error = e.status === 401 ? 'This key is not connected any more. Make a new one in TaxiDesk > Settings.' : e.message;
      this.log(`round failed: ${e.message}`);
    }
  }

  async sendWaiting(me) {
    const { messages = [], calls } = await this.call('pull', { ready: !!me.ready, number: me.number || undefined });
    if (calls && typeof calls === 'object') this.calls = { on: calls.on === true, ring_s: Math.max(0, Math.min(60, Number(calls.ring_s) || 0)) };
    this.status.online = true; this.status.error = '';
    for (const [i, m] of messages.entries()) {
      if (i) await this.sleep(this.gapMs + Math.floor(Math.random() * this.gapMs));   // not too fast: a burst looks like spam
      let r;
      try { r = await this.wa.send(m.to, m.body); }
      catch (e) { r = { state: 'unknown', error: `Send outcome is uncertain: ${e.message}`.slice(0, 300) }; }
      if (r.state === 'sent') this.status.sent++; else this.status.failed++;
      await this.call('result', { id: m.id, state: r.state, provider_id: r.providerId, error: r.error }).catch((e) => this.log(`report failed: ${e.message}`));
    }
  }

  receive(msg) {
    if (!msg || typeof msg.id !== 'string' || !/^\d{8,15}$/.test(msg.from || '')) return;
    if (this.store.incoming.some((m) => m.id === msg.id)) return;
    const kind = ['audio', 'image'].includes(msg.kind) ? msg.kind : 'text';
    const image = kind === 'image' && typeof msg.image === 'string' && msg.image.length <= MAX_IMAGE && /^[A-Za-z0-9+/=]+$/.test(msg.image) ? msg.image : '';
    if (kind === 'image' && !image) return;   // a photo we couldn't read: the office sees it in the WhatsApp tab
    const audio = kind === 'audio' && typeof msg.audio === 'string' && msg.audio.length <= MAX_AUDIO && /^[A-Za-z0-9+/=]+$/.test(msg.audio) ? msg.audio : '';
    const mime = audio && typeof msg.mime === 'string' && /^audio\/[a-z0-9.+-]+$/i.test(msg.mime) ? msg.mime : 'audio/ogg';
    this.store.incoming.push({ id: msg.id, from: msg.from, name: String(msg.name || '').slice(0, 100), text: String(msg.text || '').slice(0, 4000), kind, ...(image ? { image } : {}), ...(audio ? { audio, mime } : {}),
      ...(typeof msg.quoted === 'string' && /^[A-Za-z0-9]{6,80}$/.test(msg.quoted) ? { quoted: msg.quoted } : {}) });
    this.store.incoming = this.store.incoming.slice(-500);
    // photos and voice notes are big: keep only the latest 20 waiting
    const photos = this.store.incoming.filter((m) => m.image || m.audio);
    if (photos.length > 20) { const drop = new Set(photos.slice(0, photos.length - 20).map((m) => m.id)); this.store.incoming = this.store.incoming.filter((m) => !drop.has(m.id)); }
    this.store.save();
  }

  /** Every 10 minutes: save the firm's customers and clients as WhatsApp contacts, new or renamed ones only,
   *  at most 10 a round so sending is never held up for long. */
  async saveContacts() {
    if (!this.wa.saveContact || this.now() - this.contactsAt < 600_000) return;
    this.store.saved ||= {};
    let contacts = [];
    try { ({ contacts = [] } = await this.call('contacts')); }
    catch (e) { this.contactsAt = this.now(); this.log(`contacts not fetched: ${e.message}`); return; }   // never stops sending
    const todo = contacts.filter((c) => c && /^\d{8,15}$/.test(c.phone) && typeof c.name === 'string' && c.name.trim() && this.store.saved[c.phone] !== c.name);
    for (const c of todo.slice(0, 10)) {
      try {
        await this.wa.saveContact(c.phone, c.name.trim());
        this.store.saved[c.phone] = c.name;   // not on WhatsApp counts too, so it isn't tried every round
      } catch (e) { this.log(`contact not saved: ${e.message}`); }
    }
    if (todo.length) this.store.save();
    if (todo.length <= 10) this.contactsAt = this.now();   // more left: carry on next round
  }

  /** Passes on what came in; returns how many TaxiDesk took. */
  async flushIncoming() {
    let taken = 0;
    while (this.store.incoming.length) {
      // up to 20 texts at a time; a photo or voice note always goes on its own
      const big = (m) => !!(m.image || m.audio);
      const first = this.store.incoming[0];
      const batch = big(first) ? [first] : this.store.incoming.slice(0, 20).filter((m, i, all) => !all.slice(0, i + 1).some(big));
      const { ack = [] } = await this.call('incoming', { messages: batch });
      if (!ack.length) break;
      this.store.incoming = this.store.incoming.filter((m) => !ack.includes(m.id));
      this.status.received += ack.length;
      taken += ack.length;
      this.store.save();
    }
    return taken;
  }
}

module.exports = { Relay, RELAY_URL };
