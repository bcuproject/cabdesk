// The walkie-talkie's sound (web/walkie-sound.js): the hiss before the voice goes, the first sound stays, and loud and quiet come out alike.
// node supabase/tests/walkie_sound.mjs
globalThis.addEventListener = () => {};
const { tidy } = await import("../../web/walkie-sound.js");
const RATE = 48000; let bad = 0, seed = 1;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
const db = (x, from, to) => { let e = 0; for (let i = from * RATE | 0; i < to * RATE; i++) e += x[i] * x[i]; return 10 * Math.log10(e / ((to - from) * RATE) + 1e-12); };
const ok = (what, yes, got) => { console.log(yes ? "ok " : "BAD", what, got); if (!yes) bad++; };
/** 3 seconds: hiss, a soft "s" at 0.6 (8% of the voice), the voice from 0.7 with a gap at 1.6 to 2 */
const message = (loud, hiss, soft = 0.08) => Float32Array.from({ length: 3 * RATE }, (_, i) => { const t = i / RATE;
  const v = t >= 0.7 && t < 2.7 && !(t >= 1.6 && t < 2) ? Math.sin(2 * Math.PI * 180 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t)) : t >= 0.6 && t < 0.7 ? noise() * soft : 0;
  return v * loud + noise() * hiss; });
for (const [name, loud, hiss, less] of [["quiet cab", 0.3, 0.004, 15], ["noisy cab", 0.3, 0.02, 10], ["quiet talker", 0.03, 0.0004, 15], ["shouting", 0.95, 0.004, 15]]) {
  const was = message(loud, hiss), x = tidy(was.slice(), RATE), before = db(was, 0.75, 1.55) - db(was, 0.05, 0.4), after = db(x, 0.75, 1.55) - db(x, 0.05, 0.4);
  ok(`${name}: the hiss before the voice is at least ${less} dB lower`, after - before >= less, (after - before).toFixed(1));
  ok(`${name}: the voice is as loud as any other`, Math.abs(db(x, 0.75, 1.55) + 18) < 3, db(x, 0.75, 1.55).toFixed(1));
  const kept = db(x, 0.62, 0.7) - db(x, 0.75, 1.55) - (db(was, 0.62, 0.7) - db(was, 0.75, 1.55));
  ok(`${name}: the soft first sound isn't turned down`, kept > -2, kept.toFixed(1));
  ok(`${name}: never over full`, x.every((v) => Math.abs(v) < 1), "");
}
const empty = Float32Array.from({ length: 2 * RATE }, () => noise() * 0.02), was = db(empty, 0.1, 1.9);
ok("nobody talking: the hiss isn't turned up", db(tidy(empty, RATE), 0.1, 1.9) <= was + 0.5, "");
ok("a very short sound is left alone", tidy(new Float32Array(100), RATE).length === 100, "");
console.log(bad ? `${bad} bad` : "all ok"); process.exit(bad ? 1 : 0);
