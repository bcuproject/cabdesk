'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { GroupPoster } = require('../groups.cjs');

const KEY = 'a'.repeat(64), GROUP = { id: '120363041234567890@g.us', name: 'Drivers' };
function fake({ posts = [], ready = true, result = { state: 'sent' }, wrong = false, group = GROUP, key = KEY } = {}) {
  const calls = [], sent = [];
  const fetch = async (url, req) => {
    const name = url.split('/').pop(), body = JSON.parse(req.body);
    calls.push([name, body]);
    if (wrong) return { ok: false, status: 403, json: async () => ({ message: 'Wrong key' }) };
    return { ok: true, status: 200, json: async () => (name === 'group_take' ? { on: true, ...(body.p_ready && posts.length ? { post: posts.shift() } : {}) } : null) };
  };
  const wa = { ready: async () => ({ ready }), sendGroup: async (id, t) => { sent.push([id, t]); if (result instanceof Error) throw result; return result; } };
  const store = { groupKey: key, group, saves: 0, save() { this.saves++; } };
  return { p: new GroupPoster({ wa, store, fetch }), calls, sent, store, done: () => calls.filter(([n]) => n === 'group_done').map(([, b]) => b) };
}

test('posts a job to the chosen group once and says so', async () => {
  const f = fake({ posts: [{ id: 'p1', text: 'New job J1' }] });
  await f.p.tick(); await f.p.tick();
  assert.deepStrictEqual(f.sent, [[GROUP.id, 'New job J1']]);
  assert.deepStrictEqual(f.done(), [{ p_key: KEY, p_id: 'p1', p_state: 'sent', p_error: null }]);
  assert.strictEqual(f.p.status.posted, 1);
});

test('one that may not have gone is reported as unknown and not sent again', async () => {
  const f = fake({ posts: [{ id: 'p1', text: 'x' }], result: new Error('timeout') });
  await f.p.tick(); await f.p.tick();
  assert.strictEqual(f.sent.length, 1);
  assert.strictEqual(f.done()[0].p_state, 'unknown');
});

test('asks for nothing without a key, and takes no post without WhatsApp or a group', async () => {
  const none = fake({ key: '' });
  await none.p.tick();
  assert.strictEqual(none.calls.length, 0);
  for (const o of [{ ready: false }, { group: null }]) {
    const f = fake({ posts: [{ id: 'p1', text: 'x' }], ...o });
    await f.p.tick();
    assert.strictEqual(f.calls[0][1].p_ready, false);
    assert.strictEqual(f.sent.length, 0);
  }
});

test('a wrong key is not kept, and a good one clears the old group', async () => {
  const bad = fake({ wrong: true, key: '' });
  await assert.rejects(bad.p.setKey(KEY), /stopped working/);
  await assert.rejects(bad.p.setKey('hello'), /not a job group key/);
  assert.strictEqual(bad.store.groupKey, '');
  const f = fake();
  await f.p.setKey(` ${'b'.repeat(64)} `);
  assert.deepStrictEqual([f.store.groupKey, f.store.group], ['b'.repeat(64), null]);
  await assert.rejects(f.p.setGroup({ id: '447700900001@c.us', name: 'Not a group' }), /Choose a group/);
  await f.p.setGroup(GROUP);
  assert.deepStrictEqual(f.store.group, GROUP);
});
