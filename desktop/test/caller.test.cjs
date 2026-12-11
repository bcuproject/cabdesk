'use strict';
// caller.js runs inside WhatsApp Web. Here it runs against a pretend WA-JS, to check the call flow end to end.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'caller.js'), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function world({ config = { on: true, ring_s: 0 }, start = { answer: true, audio: 'R1JFRVQ=', filler: '', max_s: 60 }, turns = [] } = {}) {
  const ev = new EventEmitter();
  const did = [], asked = [];
  let active = null;
  const WPP = {
    on: (n, f) => ev.on(n, f), off: (n, f) => ev.off(n, f),
    contact: { getPnLidEntry: async () => null },
    call: {
      getActiveCall: () => active,
      enableAudioInjection: (v) => did.push(['inject', v]),
      enableAudioCapture: (v) => did.push(['capture', v === false ? false : true]),
      accept: async (id) => { did.push(['accept', id]); ev.emit('call.state_changed', { id, stateName: 'CallActive' }); return true; },
      end: async (id) => { did.push(['end', id]); ev.emit('call.ended', { id, endedByMe: true }); return true; },
      playAudio: async (src) => { did.push(['play', src.slice(src.indexOf(',') + 1)]); },
      stopAudio: () => {},
    },
  };
  const cabdesk = {
    log: () => {},
    call: async (action, body) => {
      asked.push([action, body]);
      if (action === 'config') return config;
      if (action === 'call_start') return start;
      if (action === 'call_turn') return turns.shift() ?? { heard: '', text: 'bye', audio: 'QllF', hangup: true };
      return { ok: true };
    },
  };
  const ctx = { window: {}, WPP, setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, Promise, Float32Array, Uint8Array, ArrayBuffer, DataView, String, Number, Set, Map, btoa: (s) => Buffer.from(s, 'binary').toString('base64') };
  ctx.window.cabdesk = cabdesk; ctx.window.__cabdeskCaller = false;
  vm.createContext(ctx);
  vm.runInContext(SRC.replace(/window\.cabdesk/g, 'window.cabdesk'), ctx);
  const ring = (id = 'C1', from = '447700900123@c.us') => { active = { id }; ev.emit('call.incoming_call', { id, isGroup: false, sender: from, peerJid: from }); };
  // 60 ms frames of 16 kHz audio: loud (speech) or quiet
  const frame = (loud) => { const s = new Float32Array(960); for (let i = 0; i < s.length; i++) s[i] = loud ? 0.2 * Math.sin(i / 3) : 0.001 * Math.sin(i); return s; };
  const talk = async (ms) => { for (let t = 0; t < ms; t += 60) ev.emit('call.audio_frame', { source: 'remote', samples: frame(true) }); };
  const hush = async (ms) => { for (let t = 0; t < ms; t += 60) ev.emit('call.audio_frame', { source: 'remote', samples: frame(false) }); };
  return { ev, did, asked, ring, talk, hush };
}

test('answers, greets, sends what the caller says, speaks the answer and hangs up when booked', async () => {
  const w = world({ turns: [{ heard: 'Euston to Heathrow at 9', text: 'Got it', audio: 'R09U', hangup: true }] });
  w.ring();
  await wait(700);   // config, start, accept, settle, greeting
  assert.deepStrictEqual(w.asked.map((a) => a[0]).slice(0, 2), ['config', 'call_start']);
  assert.strictEqual(w.asked[1][1].from, '447700900123');
  assert.ok(w.did.some((d) => d[0] === 'accept'));
  assert.deepStrictEqual(w.did.find((d) => d[0] === 'play'), ['play', 'R1JFRVQ=']);
  await w.hush(600); await w.talk(1200); await w.hush(900);
  await wait(800);
  const turn = w.asked.find((a) => a[0] === 'call_turn');
  assert.ok(turn, 'a turn was sent');
  const wavBytes = Buffer.from(turn[1].audio, 'base64');
  assert.strictEqual(wavBytes.toString('ascii', 0, 4), 'RIFF');
  assert.ok(wavBytes.length > 44 + 1200 / 1000 * 16000 * 2, 'the speech is in it');
  assert.ok(w.did.some((d) => d[0] === 'play' && d[1] === 'R09U'));
  assert.ok(w.did.some((d) => d[0] === 'end'));
  assert.ok(w.asked.some((a) => a[0] === 'call_end'));
});

test('leaves the call alone when AI calls are off', async () => {
  const w = world({ config: { on: false } });
  w.ring();
  await wait(100);
  assert.deepStrictEqual(w.asked.map((a) => a[0]), ['config']);
  assert.ok(!w.did.some((d) => d[0] === 'accept' || d[0] === 'inject'));
});

test('the office picking up first wins, and its microphone is left alone', async () => {
  const w = world({ config: { on: true, ring_s: 1 } });
  w.ring();
  await wait(200);
  w.ev.emit('call.state_changed', { id: 'C1', stateName: 'CallActive' });   // answered on this PC by a person
  await wait(1300);
  assert.ok(!w.asked.some((a) => a[0] === 'call_start'));
  assert.ok(!w.did.some((d) => d[0] === 'accept' || d[0] === 'inject'));
});

test('a caller who hangs up while it rings is not answered', async () => {
  const w = world({ config: { on: true, ring_s: 1 } });
  w.ring();
  await wait(200);
  w.ev.emit('call.ended', { id: 'C1' });
  await wait(1300);
  assert.ok(!w.asked.some((a) => a[0] === 'call_start'));
});

test('a short cough is not sent as speech', async () => {
  const w = world({ turns: [] });
  w.ring();
  await wait(700);
  await w.talk(120); await w.hush(1200);
  await wait(200);
  assert.ok(!w.asked.some((a) => a[0] === 'call_turn'));
});
