'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Relay } = require('../relay.cjs');

function fake({ outbox = [], sendResult = { state: 'sent', providerId: 'w1' }, status = 200 } = {}) {
  const calls = [];
  const store = { incoming: [], saves: 0, save() { this.saves++; } };
  const fetch = async (_url, req) => {
    const body = JSON.parse(req.body);
    calls.push(body);
    const reply = body.action === 'pull' ? { messages: outbox.splice(0) }
      : body.action === 'incoming' ? { ack: body.messages.map((m) => m.id) } : { ok: true };
    return { ok: status < 300, status, json: async () => (status < 300 ? reply : { error: 'nope' }) };
  };
  const sent = [];
  const wa = { ready: async () => ({ ready: true, number: '447700900111' }), send: async (to, b) => { sent.push([to, b]); if (sendResult instanceof Error) throw sendResult; return sendResult; } };
  const relay = new Relay({ key: 'k'.repeat(64), wa, store, fetch, sleep: async () => {}, gapMs: 0 });
  return { relay, calls, sent, store };
}

test('sends what is waiting and reports each result', async () => {
  const f = fake({ outbox: [{ id: 'a', to: '447700900001', body: 'hi' }, { id: 'b', to: '447700900002', body: 'yo' }] });
  await f.relay.tick();
  assert.deepStrictEqual(f.sent, [['447700900001', 'hi'], ['447700900002', 'yo']]);
  const results = f.calls.filter((c) => c.action === 'result');
  assert.deepStrictEqual(results.map((r) => [r.id, r.state]), [['a', 'sent'], ['b', 'sent']]);
  assert.strictEqual(f.calls[0].ready, true);
  assert.strictEqual(f.calls[0].number, '447700900111');
});

test('a send that throws is reported as unknown, never retried', async () => {
  const f = fake({ outbox: [{ id: 'a', to: '447700900001', body: 'hi' }], sendResult: new Error('timeout') });
  await f.relay.tick();
  await f.relay.tick();
  assert.strictEqual(f.sent.length, 1);
  assert.strictEqual(f.calls.find((c) => c.action === 'result').state, 'unknown');
});

test('incoming messages are kept until TaxiDesk acknowledges them', async () => {
  const f = fake();
  f.relay.receive({ id: 'm1', from: '447700900003', text: 'YES' });
  f.relay.receive({ id: 'm1', from: '447700900003', text: 'YES' });   // duplicate ignored
  f.relay.receive({ id: 'm2', from: 'not-a-number', text: 'x' });     // ignored
  assert.strictEqual(f.store.incoming.length, 1);
  await f.relay.tick();
  assert.strictEqual(f.store.incoming.length, 0);
  assert.strictEqual(f.calls.find((c) => c.action === 'incoming').messages[0].text, 'YES');
});

test('photos are passed on one at a time, and unreadable ones are dropped', async () => {
  const f = fake();
  f.relay.receive({ id: 't1', from: '447700900003', text: 'my card', kind: 'text' });
  f.relay.receive({ id: 'p1', from: '447700900003', kind: 'image', image: 'aGVsbG8=' });
  f.relay.receive({ id: 'p2', from: '447700900003', kind: 'image', image: 'not base64!' });
  f.relay.receive({ id: 't2', from: '447700900003', text: 'thanks', kind: 'text' });
  assert.deepStrictEqual(f.store.incoming.map((m) => m.id), ['t1', 'p1', 't2']);
  await f.relay.tick();
  const sent = f.calls.filter((c) => c.action === 'incoming').map((c) => c.messages.map((m) => m.id));
  assert.deepStrictEqual(sent, [['t1'], ['p1'], ['t2']]);
  assert.strictEqual(f.store.incoming.length, 0);
});

test('a disconnected key shows a clear message', async () => {
  const f = fake({ status: 401 });
  await f.relay.tick();
  assert.strictEqual(f.relay.status.online, false);
  assert.match(f.relay.status.error, /Make a new one/);
});

test('a reply made while taking a message in is sent in the same round', async () => {
  const f = fake();
  const fetch0 = f.relay.fetch;
  f.relay.fetch = async (u, req) => {
    const r = await fetch0(u, req);
    if (JSON.parse(req.body).action === 'incoming') f.relay.fetch = async (u2, r2) => {   // TaxiDesk queues its answer
      const b = JSON.parse(r2.body);
      if (b.action === 'pull') return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'r1', to: '447700900003', body: 'Got it' }] }) };
      return fetch0(u2, r2);
    };
    return r;
  };
  f.relay.receive({ id: 'm1', from: '447700900003', text: 'Cab now please' });
  await f.relay.tick();
  assert.deepStrictEqual(f.sent, [['447700900003', 'Got it']]);
});

test('a message that arrives mid-round gets another round straight after', async () => {
  const f = fake();
  let rounds = 0;
  const round = f.relay.round.bind(f.relay);
  f.relay.round = async () => { rounds++; if (rounds === 1) { f.relay.receive({ id: 'm9', from: '447700900004', text: 'hi' }); f.relay.tick(); } await round(); };
  await f.relay.tick();
  assert.strictEqual(rounds, 2);
  assert.strictEqual(f.store.incoming.length, 0);
});

test('saves new or renamed customers as WhatsApp contacts, once, every 10 minutes', async () => {
  const f = fake();
  let list = [{ phone: '447700900005', name: 'Ann Lee' }, { phone: '447700900006', name: 'Bob' }, { phone: 'x', name: 'bad' }];
  const fetch0 = f.relay.fetch;
  f.relay.fetch = async (u, req) => (JSON.parse(req.body).action === 'contacts'
    ? { ok: true, status: 200, json: async () => ({ contacts: list }) } : fetch0(u, req));
  const saved = [];
  f.relay.wa.saveContact = async (p, n) => { saved.push([p, n]); return 'saved'; };
  let t = 1_000_000; f.relay.now = () => t;
  await f.relay.tick();
  assert.deepStrictEqual(saved, [['447700900005', 'Ann Lee'], ['447700900006', 'Bob']]);
  await f.relay.tick();                       // within 10 minutes: not asked again
  assert.strictEqual(saved.length, 2);
  list = [{ phone: '447700900005', name: 'Ann Lee' }, { phone: '447700900006', name: 'Bob Smith' }];
  t += 600_000;
  await f.relay.tick();                       // only the renamed one
  assert.deepStrictEqual(saved.slice(2), [['447700900006', 'Bob Smith']]);
});

test('a contacts error never stops messages', async () => {
  const f = fake({ outbox: [{ id: 'a', to: '447700900001', body: 'hi' }] });
  const fetch0 = f.relay.fetch;
  f.relay.fetch = async (u, req) => (JSON.parse(req.body).action === 'contacts' ? { ok: false, status: 400, json: async () => ({ error: 'Unknown action' }) } : fetch0(u, req));
  f.relay.wa.saveContact = async () => 'saved';
  await f.relay.tick();
  assert.strictEqual(f.sent.length, 1);
  assert.strictEqual(f.relay.status.online, true);
});

test('a swipe-reply keeps the id of the message it answers', async () => {
  const f = fake();
  f.relay.receive({ id: 'm1', from: '447700900003', text: 'Yes', quoted: '3EB0ABC123' });
  f.relay.receive({ id: 'm2', from: '447700900003', text: 'Yes', quoted: 'bad id!' });
  await f.relay.tick();
  const sent = f.calls.find((c) => c.action === 'incoming').messages;
  assert.strictEqual(sent[0].quoted, '3EB0ABC123');
  assert.strictEqual(sent[1].quoted, undefined);
});

test('a voice note travels with its sound, on its own, like a photo', async () => {
  const f = fake();
  f.relay.receive({ id: 'v1', from: '447700900003', kind: 'audio', audio: 'T2dnUw==', mime: 'audio/ogg' });
  f.relay.receive({ id: 't1', from: '447700900003', text: 'hello' });
  f.relay.receive({ id: 'v2', from: '447700900003', kind: 'audio', audio: 'not base64!', mime: 'audio/ogg' });
  await f.relay.tick();
  const batches = f.calls.filter((c) => c.action === 'incoming').map((c) => c.messages);
  assert.deepStrictEqual(batches[0].map((m) => [m.id, m.audio, m.mime]), [['v1', 'T2dnUw==', 'audio/ogg']]);
  assert.strictEqual(batches[1][0].id, 't1');
  assert.strictEqual(batches[1][1].audio, undefined);   // unreadable sound: sent as a plain voice note marker
});

test('AI phone call settings come with each check-in and are tidied', async () => {
  const store = { incoming: [], save() {} };
  const fetch = async (_url, req) => {
    const body = JSON.parse(req.body);
    const reply = body.action === 'pull' ? { messages: [], calls: { on: true, ring_s: 500, extra: 'x' } } : { ok: true };
    return { ok: true, status: 200, json: async () => reply };
  };
  const wa = { ready: async () => ({ ready: true, number: '447700900111' }), send: async () => ({ state: 'sent' }) };
  const relay = new Relay({ key: 'k'.repeat(64), wa, store, fetch, sleep: async () => {}, gapMs: 0 });
  assert.deepStrictEqual(relay.calls, { on: false, ring_s: 10 });
  await relay.tick();
  assert.deepStrictEqual(relay.calls, { on: true, ring_s: 60 });
});

test('a streamed reply: the JSON line first, then the speech in whole 16-bit samples', async () => {
  const head = Buffer.from(JSON.stringify({ text: 'Got it', hangup: false, streamed: true }) + '\n');
  const parts = [Buffer.concat([head.subarray(0, 5)]), Buffer.concat([head.subarray(5), Buffer.from([1, 2, 3])]), Buffer.from([4, 5])];
  const fetch = async () => ({ ok: true, status: 200, body: new ReadableStream({ start(c) { for (const p of parts) c.enqueue(new Uint8Array(p)); c.close(); } }) });
  const relay = new Relay({ key: 'k'.repeat(64), wa: {}, store: { incoming: [] }, fetch });
  const got = [];
  const r = await relay.callStream('call_turn', { stream: true }, (pcm) => got.push([...pcm]));
  assert.deepStrictEqual(r, { text: 'Got it', hangup: false, streamed: true });
  assert.deepStrictEqual(got, [[1, 2], [3, 4]]);
});

test('a streamed request that TaxiDesk refuses throws its error', async () => {
  const fetch = async () => ({ ok: false, status: 400, body: null, json: async () => ({ error: 'no such call' }) });
  const relay = new Relay({ key: 'k'.repeat(64), wa: {}, store: { incoming: [] }, fetch });
  await assert.rejects(relay.callStream('call_turn', {}, () => {}), /no such call/);
});
