// The part of the backup app that talks to TaxiDesk. No Electron here, so it can be tested on its own.
//   every 15 s: check in and pick up waiting messages, send them one at a time with a pause, report each result
//   incoming messages are kept (in the store, on disk) until TaxiDesk confirms it has them
'use strict';

const RELAY_URL = 'https://dbytafxjoxwvwpnhykrr.supabase.co/functions/v1/relay';
const PUBLIC_KEY = 'sb_publishable_wlxqGVAE87-kp7-wi0X56w_CUVeYGMk';   // TaxiDesk's public web key (safe to ship)

class Relay {
  /**
   * @param {object} o
   * @param {string} o.key          the firm's backup key from TaxiDesk Settings
   * @param {object} o.wa           { ready(): Promise<{ready:boolean, number:string|null}>, send(to, body): Promise<{state, providerId?, error?}> }
   * @param {object} o.store        { incoming: [], save() }
   * @param {Function} [o.fetch]
   * @param {Function} [o.sleep]
   * @param {Function} [o.log]
   * @param {number} [o.gapMs]      pause between two sends (a random part is added)
   */
  constructor(o) {
    Object.assign(this, { fetch: globalThis.fetch, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), log: () => {}, gapMs: 4000 }, o);
    this.busy = false;
    this.status = { company: '', online: false, sent: 0, failed: 0, received: 0, error: '' };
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

  /** One round: check in, send what's waiting, pass on what came in. Never runs twice at once. */
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const me = await this.wa.ready();
      const { messages = [] } = await this.call('pull', { ready: !!me.ready, number: me.number || undefined });
      this.status.online = true; this.status.error = '';
      for (const m of messages) {
        let r;
        try { r = await this.wa.send(m.to, m.body); }
        catch (e) { r = { state: 'unknown', error: `Send outcome is uncertain: ${e.message}`.slice(0, 300) }; }
        if (r.state === 'sent') this.status.sent++; else this.status.failed++;
        await this.call('result', { id: m.id, state: r.state, provider_id: r.providerId, error: r.error }).catch((e) => this.log(`report failed: ${e.message}`));
        await this.sleep(this.gapMs + Math.floor(Math.random() * this.gapMs));   // not too fast: a burst looks like spam
      }
      await this.flushIncoming();
    } catch (e) {
      this.status.online = false;
      this.status.error = e.status === 401 ? 'This key is not connected any more. Make a new one in TaxiDesk > Settings.' : e.message;
      this.log(`round failed: ${e.message}`);
    } finally {
      this.busy = false;
    }
  }

  receive(msg) {
    if (!msg || typeof msg.id !== 'string' || !/^\d{8,15}$/.test(msg.from || '')) return;
    if (this.store.incoming.some((m) => m.id === msg.id)) return;
    this.store.incoming.push({ id: msg.id, from: msg.from, name: String(msg.name || '').slice(0, 100), text: String(msg.text || '').slice(0, 4000), kind: msg.kind === 'audio' ? 'audio' : 'text' });
    this.store.incoming = this.store.incoming.slice(-500);
    this.store.save();
  }

  async flushIncoming() {
    while (this.store.incoming.length) {
      const batch = this.store.incoming.slice(0, 20);
      const { ack = [] } = await this.call('incoming', { messages: batch });
      if (!ack.length) break;
      this.store.incoming = this.store.incoming.filter((m) => !ack.includes(m.id));
      this.status.received += ack.length;
      this.store.save();
    }
  }
}

module.exports = { Relay, RELAY_URL };
