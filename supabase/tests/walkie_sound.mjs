// The walkie-talkie's sound (web/walkie-sound.js): the hiss before the voice goes, the first sound stays, and loud and quiet come out alike.
// node supabase/tests/walkie_sound.mjs
let taps = [], tapping = false;
globalThis.addEventListener = (ev, f) => { if (ev === "pointerup") taps.push(f); };
const { tidy, player, recorder } = await import(process.env.SOUND ?? "../../web/walkie-sound.js");
const RATE = 48000; let bad = 0, seed = 1;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
const db = (x, from, to) => { let e = 0; for (let i = from * RATE | 0; i < to * RATE; i++) e += x[i] * x[i]; return 10 * Math.log10(e / ((to - from) * RATE) + 1e-12); };
const ok = (what, yes, got) => { console.log(yes ? "ok " : "BAD", what, got); if (!yes) bad++; };
/** 3 seconds: hiss, a soft "s" at 0.6 (8% of the voice), the voice from 0.7 with a gap at 1.6 to 2 */
const message = (loud, hiss, soft = 0.08) => Float32Array.from({ length: 3 * RATE }, (_, i) => { const t = i / RATE;
  const v = t >= 0.7 && t < 2.7 && !(t >= 1.6 && t < 2) ? Math.sin(2 * Math.PI * 180 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t)) : t >= 0.6 && t < 0.7 ? noise() * soft : 0;
  return v * loud + noise() * hiss; });
for (const [name, loud, hiss, less] of [["quiet cab", 0.3, 0.004, 15], ["noisy cab", 0.3, 0.02, 9], ["quiet talker", 0.03, 0.0004, 15], ["shouting", 0.95, 0.004, 15]]) {
  const was = message(loud, hiss), x = tidy(was.slice(), RATE), before = db(was, 0.75, 1.55) - db(was, 0.05, 0.4), after = db(x, 0.75, 1.55) - db(x, 0.05, 0.4);
  ok(`${name}: the hiss before the voice is at least ${less} dB lower`, after - before >= less, (after - before).toFixed(1));
  ok(`${name}: the voice is as loud as any other`, Math.abs(db(x, 0.75, 1.55) + 11) < 3.5, db(x, 0.75, 1.55).toFixed(1));
  const kept = db(x, 0.62, 0.7) - db(x, 0.75, 1.55) - (db(was, 0.62, 0.7) - db(was, 0.75, 1.55));
  ok(`${name}: the soft first sound isn't turned down`, kept > -2, kept.toFixed(1));
  ok(`${name}: never over full`, x.every((v) => Math.abs(v) < 1), "");
}
// The hiss mustn't jump up just before the voice: that is heard as a short burst.
for (const hiss of [0.001, 0.004, 0.01]) {
  const x = tidy(Float32Array.from({ length: 3 * RATE }, (_, i) => { const t = i / RATE; return (t >= 1 && t < 2.7 ? Math.sin(2 * Math.PI * 170 * t) * 0.3 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t)) : 0) + noise() * hiss; }), RATE), jump = db(x, 0.9, 0.95) - db(x, 0.3, 0.8);
  ok("no burst of hiss just before the voice", jump < 8, jump.toFixed(1));
}
// A microphone that opens with 0.27 seconds of hiss, then quiet, then the voice (measured on a real message): turned well down.
const opens = (start) => Float32Array.from({ length: 3 * RATE }, (_, i) => { const t = i / RATE; return (t >= 0.72 && t < 2.7 ? Math.sin(2 * Math.PI * 170 * t) * 0.1 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t)) : 0) + (t < 0.27 ? start(t) : 0) + noise() * 0.0002; });
{ const x = tidy(opens(() => noise() * 0.03), RATE), left = db(x, 0.02, 0.25) - db(x, 0.8, 2.6); ok("a burst of hiss as the microphone opens is turned well down", left < -28, left.toFixed(1)); }
{ const x = tidy(opens((t) => Math.sin(2 * Math.PI * 150 * t) * 0.02), RATE), left = db(x, 0.02, 0.25) - db(x, 0.8, 2.6); ok("a short quiet word there isn't", left > -14, left.toFixed(1)); }
// Nothing said is left out: a whisper, or a quiet phrase, before a louder one
for (const [what, low] of [["a whisper", () => noise() * 0.03], ["a quiet phrase", (t) => Math.sin(2 * Math.PI * 200 * t) * 0.02]]) {
  const was = Float32Array.from({ length: 4 * RATE }, (_, i) => { const t = i / RATE; return (t >= 0.3 && t < 1.3 ? low(t) : t >= 1.8 && t < 3.5 ? Math.sin(2 * Math.PI * 170 * t) * 0.3 : 0) + noise() * 0.0005; }), x = tidy(was.slice(), RATE);
  const kept = db(x, 0.35, 1.25) - db(was, 0.35, 1.25);
  ok(`${what} before a louder phrase stays, and is louder than it was`, x.length === was.length && kept > 0, kept.toFixed(1));
}
const empty = Float32Array.from({ length: 2 * RATE }, () => noise() * 0.02), was = db(empty, 0.1, 1.9);
ok("nobody talking: the hiss isn't turned up", db(tidy(empty, RATE), 0.1, 1.9) <= was + 0.5, "");
for (const secs of [3, 7, 15, 30]) {   // a 0.3 second "yes" in a long hold
  const x = Float32Array.from({ length: secs * RATE }, (_, i) => { const t = i / RATE; return (t >= 1 && t < 1.3 ? Math.sin(2 * Math.PI * 180 * t) * 0.05 : 0) + noise() * 0.0005; });
  const loud = db(tidy(x, RATE), 1.03, 1.27); ok(`one short word in ${secs} seconds is as loud as any other`, Math.abs(loud + 11) < 3, loud.toFixed(1));
}
for (const [what, to, off] of [["2.4 seconds of speech", 3.4, 1.5], ["a short \"yes\"", 1.3, 3.5]]) for (const ms of [30, 60, 100]) {   // the phone is bumped, 25 dB over the voice
  const make = (bump) => Float32Array.from({ length: 4 * RATE }, (_, i) => { const t = i / RATE;
    return (t >= 1 && t < to ? Math.sin(2 * Math.PI * 180 * t) * 0.05 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t)) : 0) + (bump && t >= 0.5 && t < 0.5 + ms / 1000 ? noise() * 0.95 : 0) + noise() * 0.0005; });
  const without = db(tidy(make(false), RATE), 1.03, to - 0.03), loud = db(tidy(make(true), RATE), 1.03, to - 0.03);
  ok(`${what} is still loud after a ${ms} ms bump`, Math.abs(loud - without) < off, `${without.toFixed(1)} > ${loud.toFixed(1)}`);
}
ok("a very short sound is left alone", tidy(new Float32Array(100), RATE).length === 100, "");

// A browser that allows sound only during a tap (an iPhone may): one tap is enough, though the message is tidy first.
const wait = (ms) => new Promise((yes) => setTimeout(yes, ms));
let speaker;
globalThis.Audio = class { constructor() { speaker = this; } setAttribute() {} pause() {}
  play() { return tapping ? (this.on = true, Promise.resolve()) : Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" })); } };
globalThis.OfflineAudioContext = class { async decodeAudioData() { await wait(20); return { sampleRate: RATE, numberOfChannels: 1, getChannelData: () => message(0.3, 0.004) }; } };
let played = 0; const play = player({ can: () => true, change() {}, say: (m) => ok(m, false, ""), played: () => played++ });
play.add({ id: 1, mime: "audio/mp4", secs: 3, audio: "QUJD" }); await wait(300);
ok("it waits for a tap", play.blocked() && !speaker.on, "");
tapping = true; for (const f of taps.splice(0)) f(); tapping = false; await wait(100);
ok("one tap plays it", speaker.on === true && !play.blocked() && !!play.playing(), "");
speaker.onended?.(); ok("and it's done", played === 1, "");

// Recording: "talking" shows only once it records, and a call during the beep frees the microphone at once.
let state = [], free = 0, rec;
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() { free++; } }] }) } } });
globalThis.MediaRecorder = class { static isTypeSupported = () => true; state = "inactive"; mimeType = "audio/mp4"; constructor() { rec = this; } start() { this.state = "recording"; } stop() { this.state = "inactive"; this.onstop(); } };
const said = [], r = recorder({ state: (s) => state.push([s, rec?.state]), say: (m) => said.push(m), clip() {} });
r.start(); await wait(300); ok("no recording while the microphone settles", r.state() === "starting" && !rec, r.state());
await wait(400); ok("talking once it records", state.at(-1)[0] === "talking" && state.at(-1)[1] === "recording", "");
r.cancel(); await wait(20); ok("a call stops it", r.state() === "" && free === 1, "");
for (const ms of [100, 450]) { r.start(); await wait(ms); r.cancel(); free--; ok(`a call ${ms} ms in frees the microphone at once`, r.state() === "" && free === 1, ""); }
r.start(); await wait(100); r.stop(); free--; ok("so does letting go before the beep, and it says why", free === 1 && said.length === 1, said[0]);
await wait(700); ok("and nothing records after it", rec.state === "inactive" && r.state() === "", "");
console.log(bad ? `${bad} bad` : "all ok"); process.exit(bad ? 1 : 0);
