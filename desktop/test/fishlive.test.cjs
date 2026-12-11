'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { encode, decode } = require('@msgpack/msgpack');
const { LiveEar } = require('../fishlive.cjs');

function fakeWs() {
  const sent = [];
  class WS {
    constructor(url, protocols) { this.url = url; this.protocols = protocols; WS.last = this; setTimeout(() => this.onopen?.(), 0); }
    send(b) { sent.push(decode(b)); }
    close() { this.closed = true; }
    emit(m) { const u = encode(m); this.onmessage?.({ data: u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) }); }
  }
  return { WS, sent };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

test('streams the call to Fish with a single-use token and passes on finished turns', async () => {
  const { WS, sent } = fakeWs();
  const turns = [], barge = [];
  const ear = new LiveEar({ token: 'ek-fish-abc', greeting: 'Hello', terms: ['Ace Cabs', 'Heathrow'], WebSocket: WS,
    onTurn: (t) => turns.push(t), onBargeIn: () => barge.push(1) });
  assert.deepStrictEqual(WS.last.protocols, ['bearer', 'ek-fish-abc']);
  assert.match(WS.last.url, /model=transcribe-stream-2/);
  ear.audio(new Int16Array(960));          // before the session starts: held, not lost
  await tick();
  assert.strictEqual(sent[0].type, 'config');
  assert.deepStrictEqual(sent[0].audio, { format: 'pcm_s16le', sample_rate: 16000, channels: 1 });
  assert.deepStrictEqual(sent[0].context.history, [{ role: 'assistant', text: 'Hello' }]);
  assert.strictEqual(sent.length, 1);
  WS.last.emit({ type: 'session_started' });
  assert.strictEqual(sent[1].type, 'audio');
  assert.strictEqual(sent[1].data.byteLength, 1920);
  WS.last.emit({ type: 'committed', text: 'Euston to [cough] Heathrow', user_turn: true });
  WS.last.emit({ type: 'committed', text: 'tv noise', user_turn: false });
  assert.deepStrictEqual(turns, ['Euston to Heathrow']);
  WS.last.emit({ type: 'user_turn_taken' });
  assert.strictEqual(barge.length, 0, 'no barge-in while the AI is quiet');
  ear.agentSpeaking(true); ear.agentSpeaking(true);
  assert.strictEqual(sent.filter((m) => m.type === 'agent_speaking').length, 1, 'only changes are sent');
  WS.last.emit({ type: 'user_turn_taken' });
  assert.strictEqual(barge.length, 1);
  ear.said('Got it');
  assert.deepStrictEqual(sent.at(-1), { type: 'context_add', items: [{ role: 'assistant', text: 'Got it' }] });
  ear.close();
  assert.strictEqual(sent.at(-1).type, 'audio_done');
  assert.strictEqual(ear.closed, true);
});

test('a fatal error from Fish ends it', async () => {
  const { WS } = fakeWs();
  const why = [];
  const ear = new LiveEar({ token: 'ek-fish-abc', WebSocket: WS, onTurn: () => {}, onClose: (w) => why.push(w) });
  await tick();
  WS.last.emit({ type: 'error', error_type: 'insufficient_balance', recoverable: false });
  assert.strictEqual(ear.closed, true);
  assert.deepStrictEqual(why, ['Fish: insufficient_balance']);
  ear.close();
});

test("the AI's own voice coming back down the line is not taken as the caller", () => {
  const { isEcho } = require('../fishlive.cjs');
  const now = Date.now();
  const recent = [{ text: 'Hello, thanks for calling maxcabs. Where would you like picking up from, where are you going, and when?', at: now }];
  assert.strictEqual(isEcho('Hello, thanks for calling', recent, now + 3000), true);
  assert.strictEqual(isEcho('maxcabs.', recent, now + 3000), false, 'one word alone could be a real answer');
  assert.strictEqual(isEcho('From 52A David Road to Coventry station', recent, now + 3000), false);
  assert.strictEqual(isEcho('Hello, thanks for calling', recent, now + 60_000), false, 'only for a short while after');
});

test('half a sentence waits for the rest, so the AI answers the whole thing', async () => {
  const { unfinished } = require('../fishlive.cjs');
  assert.strictEqual(unfinished('from Digbeth Coach Station, main entrance,'), true);
  assert.strictEqual(unfinished("And I'm going to, uh, my office at 20..."), true);
  assert.strictEqual(unfinished('I want to go to.'), true);
  assert.strictEqual(unfinished('Coventry train station.'), false);
  const { WS } = fakeWs();
  const turns = [];
  const ear = new LiveEar({ token: 'ek-fish-abc', WebSocket: WS, onTurn: (t) => turns.push(t) });
  await tick();
  WS.last.emit({ type: 'session_started' });
  WS.last.emit({ type: 'committed', text: 'Pick me up from Digbeth Coach Station,', user_turn: true });
  assert.deepStrictEqual(turns, []);
  WS.last.emit({ type: 'committed', text: 'going to Warwick Road.', user_turn: true });
  assert.deepStrictEqual(turns, ['Pick me up from Digbeth Coach Station, going to Warwick Road.']);
  WS.last.emit({ type: 'committed', text: 'At 3pm and', user_turn: true });
  await new Promise((r) => setTimeout(r, 1600));
  assert.deepStrictEqual(turns.at(-1), 'At 3pm and', 'sent anyway after a short wait');
  ear.close();
});
