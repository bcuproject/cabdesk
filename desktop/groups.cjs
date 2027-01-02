// Posts General Dispatcher's new jobs to one WhatsApp group, from this PC's WhatsApp tab (its migration 290). No Electron
// here, so it can be tested on its own. Every 15 seconds it asks for the next post with the desk's key, sends it once and says
// how it went. What a post says, and which jobs get one, is decided there. The owner switches it on and off there too.
'use strict';

const GD_URL = 'https://ylvvifxxhmabmxsvpsea.supabase.co/rest/v1/rpc/';
const GD_KEY = 'sb_publishable_AU-_IktGNEdcOoqlskNoJw_z_iKVAbP';   // General Dispatcher's public web key (safe to ship)
const GROUP_ID = /^[\d-]{8,40}@g\.us$/;

class GroupPoster {
  /**
   * @param {object} o
   * @param {object} o.wa      { ready(): Promise<{ready, number}>, sendGroup(id, text): Promise<{state, error?}> }
   * @param {object} o.store   { groupKey: '', group: null | {id, name}, save() }
   */
  constructor(o) {
    Object.assign(this, { fetch: globalThis.fetch, log: () => {} }, o);
    this.busy = false;
    this.status = { on: false, posted: 0, error: '' };
  }

  async call(name, body) {
    const res = await this.fetch(GD_URL + name, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: GD_KEY }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message === 'Wrong key' ? 'This key has stopped working. Make a new one on the Team page in General Dispatcher.' : data?.message || `General Dispatcher said ${res.status}`);
    return data;
  }

  /** Checks a new key before it's kept, and forgets the group, which may be another desk's. */
  async setKey(key) {
    const k = String(key || '').trim();
    if (!/^[0-9a-f]{64}$/.test(k)) throw new Error('That is not a job group key.');
    await this.call('group_take', { p_key: k, p_group: '', p_ready: false });
    this.store.groupKey = k; this.store.group = null; this.store.save();
  }
  async setGroup(group) {
    if (!this.store.groupKey) throw new Error('Paste the key first.');
    if (!GROUP_ID.test(group?.id || '')) throw new Error('Choose a group.');
    this.store.group = { id: group.id, name: String(group.name || 'Group').slice(0, 100) };
    this.store.save();
    await this.tick();
  }
  forget() {
    this.store.groupKey = ''; this.store.group = null; this.store.save();
    this.status = { on: false, posted: this.status.posted, error: '' };
  }

  async tick() {
    if (this.busy || !this.store.groupKey) return;
    this.busy = true;
    try {
      const key = this.store.groupKey, group = this.store.group;
      const me = await this.wa.ready();
      const r = await this.call('group_take', { p_key: key, p_group: group?.name || '', p_ready: !!(me.ready && group) });
      this.status.on = r?.on === true; this.status.error = '';
      if (!r?.post || !group) return;
      let sent;
      try { sent = await this.wa.sendGroup(group.id, String(r.post.text).slice(0, 2000)); }
      catch (e) { sent = { state: 'unknown', error: `Not sure it was posted: ${e.message}` }; }   // never sent twice
      if (sent.state === 'sent') this.status.posted++; else this.status.error = sent.error || 'A job was not posted';
      await this.call('group_done', { p_key: key, p_id: r.post.id, p_state: sent.state, p_error: sent.error ? String(sent.error).slice(0, 300) : null });
    } catch (e) {
      this.status.error = e.message;
      this.log(`job group: ${e.message}`);
    } finally { this.busy = false; }
  }
}

module.exports = { GroupPoster, GROUP_ID };
