// The sound part of the walkie-talkie: recording while a button is held, and playing messages one after another.
// The same file is in CabDesk (the driver app) and General Dispatcher (the dispatcher): change them together.
const MOST = 30;   // seconds in one message
const LOUD = -11;   // dB. How loud every voice is played, as loud as it goes without crackling
const SETTLE = 400;   // ms. Many microphones open with a burst of hiss, until their noise removal has got going. The beep waits for that
const BEEP = 120;   // ms. Recording starts when the "talk now" beep is over, so the microphone doesn't pick the beep up
const TYPES = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg"];   // mp4 first: every phone plays it

let ac = null;
const wake = () => { try { ac ??= new AudioContext(); if (ac.state === "suspended") ac.resume().catch(() => {}); } catch {} };
addEventListener("pointerdown", wake, { passive: true });   // browsers only play sound once the page has been tapped
function chirp(up) {
  wake();
  try { const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime; o.type = "sine"; o.frequency.setValueAtTime(up ? 1200 : 900, t); if (!up) o.frequency.setValueAtTime(700, t + 0.05);
    g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.1); } catch {}
}

/**
 * on.state(s): "" | "starting" | "talking". on.clip({said, mime, secs, audio}): a finished message, audio in base64.
 * on.say(words): something to tell the person. Answers { start(), stop(), cancel(), state() }.
 */
export function recorder(on) {
  let now = null, state = "";
  const set = (s) => { state = s; on.state(s); };
  async function start() {
    if (now) return;
    const me = now = { held: true, keep: true };
    const done = me.done = () => { me.mic?.getTracks().forEach((t) => t.stop()); clearTimeout(me.late); if (now === me) { now = null; set(""); } };
    me.early = () => { done(); if (me.keep) on.say("Hold the button until you hear the beep, then talk."); };
    set("starting");
    try {
      if (!globalThis.MediaRecorder || !navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't record. Open the page in Chrome or Safari.");
      // No automatic gain: it starts turned right up, so every message opened with a hiss. player() evens out the loudness instead.
      me.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 } })
        .catch((e) => { throw new Error(e.name === "NotFoundError" ? "No microphone found on this device." : "Allow the microphone, then hold the button to talk."); });
      if (!me.held) return me.early();   // let go while the microphone was starting
      await new Promise((ok) => setTimeout(ok, SETTLE));
      if (now !== me) return;   // let go, or a call came in
      const type = TYPES.find((t) => MediaRecorder.isTypeSupported?.(t)) ?? "", rec = me.rec = new MediaRecorder(me.mic, { ...(type && { mimeType: type }), audioBitsPerSecond: 64000 }), parts = [];
      rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
      rec.onerror = () => { me.keep = false; done(); on.say("The microphone stopped. Try again."); };
      rec.onstop = async () => {
        const secs = Math.min(MOST, (Date.now() - me.at) / 1000), blob = new Blob(parts); done();
        if (!me.keep) return;
        if (secs < 0.5 || !blob.size) return on.say("Hold the button until you've finished talking.");
        chirp(false);
        on.clip({ said: crypto.randomUUID(), mime: (rec.mimeType || type || "audio/webm").split(";")[0], secs: Math.round(secs * 10) / 10, audio: await base64(blob) });
      };
      chirp(true); navigator.vibrate?.(40);
      await new Promise((ok) => setTimeout(ok, BEEP + Math.min(200, (ac?.outputLatency || 0) * 1000)));   // the speaker is a little behind the page
      if (now !== me) return;
      rec.start(); me.at = Date.now(); set("talking");
      me.late = setTimeout(stop, MOST * 1000);
    } catch (e) { done(); on.say(e.message); }
  }
  function stop() {
    const me = now; if (!me?.held) return;
    me.held = false; clearTimeout(me.late);
    if (!me.at) { if (me.mic) me.early(); return; }
    setTimeout(() => { if (me.rec.state !== "inactive") me.rec.stop(); }, me.keep ? 250 : 0);   // keep the last word
  }
  return { start, stop, cancel: () => { const me = now; if (!me) return; me.keep = false; stop(); if (now === me && !me.at) me.done(); }, state: () => state };
}
const base64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(",") + 1)); r.onerror = no; r.readAsDataURL(blob); });

/**
 * How long the burst of hiss at the start is, in 10 ms frames, when a microphone opened with one: over within 0.5 seconds, then at least
 * 0.2 seconds that are 15 dB quieter. 0 if there's none, or if it has a pitch: a voice repeats itself 70 to 400 times a second, hiss doesn't.
 */
function opening(x, rate, db) {
  let end = 0;
  for (let f = 2, top = Math.max(db[0], db[1]); f <= 50 && f + 20 <= db.length && !end; f++) { if (Math.max(...db.subarray(f, f + 20)) < top - 15) end = f; top = Math.max(top, db[f]); }
  const step = Math.max(1, Math.round(rate / 8000)), hz = rate / step, n = Math.round(rate / 100), size = Math.round(hz * 0.03);
  const y = Float32Array.from({ length: Math.min(Math.floor(x.length / step), Math.ceil(hz * 0.6)) }, (_, i) => { let v = 0; for (let k = 0; k < step; k++) v += x[i * step + k]; return v; });
  for (let f = 0, run = 0; f < end; f++) {
    const at = Math.floor(f * n / step); let best = 0;
    for (let lag = Math.floor(hz / 400); lag <= hz / 70 && at + size + lag < y.length; lag++) {
      let ab = 0, aa = 0, bb = 0; for (let i = at; i < at + size; i++) { ab += y[i] * y[i + lag]; aa += y[i] ** 2; bb += y[i + lag] ** 2; }
      best = Math.max(best, ab / Math.sqrt(aa * bb + 1e-12));
    }
    run = best > 0.5 ? run + 1 : 0; if (run === 3) return 0;
  }
  return end;
}
/**
 * Takes the hiss out of a message and evens out its loudness: x is mono samples at rate a second, changed in place.
 * Whatever is well below the voice is turned down, never cut to nothing, and it's back up before each word starts, so a soft first sound stays.
 */
export function tidy(x, rate) {
  const n = Math.round(rate / 100), frames = Math.ceil(x.length / n), db = new Float32Array(frames);   // 10 ms each
  if (frames < 10) return x;
  const a = Math.exp(-2 * Math.PI * 80 / rate);   // no rumble below speech
  for (let i = 0, was = 0, y = 0; i < x.length; i++) { const v = x[i]; y = a * (y + v - was); was = v; x[i] = y; }
  for (let f = 0; f < frames; f++) { let e = 0; const end = Math.min(x.length, (f + 1) * n); for (let i = f * n; i < end; i++) e += x[i] * x[i]; db[f] = 10 * Math.log10(e / (end - f * n) + 1e-10); }
  const sorted = Float32Array.from(db).sort(), voice = sorted[frames - 1 - Math.min(12, Math.floor(frames * 0.05))], floor = sorted[Math.floor(frames * 0.1)];
  // The voice is what the loudest 0.12 seconds reach, so one short word counts even in a long hold.
  const from = Math.max(voice - 28, Math.min(floor + 6, voice - 14));   // quieter than this is taken for noise
  const want = db.map((d) => Math.max(-22, Math.min(0, (d - from) * 2))), gain = new Float32Array(frames);
  const burst = opening(x, rate, db);
  // Up over the 0.12 seconds before a word and down over the 0.2 after it. A slope, not a step: opening all at once let a burst of hiss out just before the voice.
  for (let f = 0; f < frames; f++) { let g = -22; for (let k = -20; k <= 12; k++) if (f + k >= 0 && f + k < frames) g = Math.max(g, want[f + k] - (k > 0 ? Math.max(0, k - 2) * 2.2 : -k * 1.1)); gain[f] = g; }
  // loud enough to hear in a cab. Nobody talking: nothing to turn up
  // The loud parts of the voice come down towards the middle, so all of it can go up: it has to be heard over a cab's engine.
  const said = db.filter((d) => d > from).sort(), middle = said[said.length >> 1] ?? 0;   // sorted as numbers: it's a Float32Array
  let e = 0; for (const d of said) e += 10 ** ((d > middle ? middle + Math.min(4, (d - middle) * 0.4) : d) / 10) / said.length;   // one bump of the phone hardly counts
  for (let f = 0; f < frames; f++) { let top = middle; for (let k = Math.max(0, f - 2); k <= Math.min(frames - 1, f + 2); k++) top = Math.max(top, db[k]); gain[f] -= (top - middle) * 0.6; }
  const lift = Math.max(-12, Math.min(voice < -65 || voice - floor < 8 ? 0 : 36, LOUD - 10 * Math.log10(e + 1e-10)));   // nobody talking: nothing to turn up
  for (let f = 0; f < burst; f++) gain[f] -= Math.max(0, Math.min(24, Math.max(...db.subarray(0, burst)) - (voice - 38)));   // turned down, not cut: it could be a whisper
  let g = 10 ** ((gain[0] + lift) / 20);
  const slow = 1 - Math.exp(-1 / (rate * 0.015));   // no clicks
  for (let i = 0; i < x.length; i++) {
    if (i % n === 0) want[0] = 10 ** ((gain[i / n] + lift) / 20);
    g += (want[0] - g) * slow;
    const v = x[i] * g * Math.min(1, i / (rate * 0.01), (x.length - i) / (rate * 0.01)), s = Math.abs(v);
    x[i] = s > 0.7 ? Math.sign(v) * (0.7 + 0.28 * Math.tanh((s - 0.7) / 0.28)) : v;   // rounds off peaks instead of crackling
  }
  return x;
}
function wav(x, rate) {
  const v = new DataView(new ArrayBuffer(44 + x.length * 2)), s = (at, t) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  s(0, "RIFF"); v.setUint32(4, 36 + x.length * 2, true); s(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, "data"); v.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) v.setInt16(44 + i * 2, x[i] * 32767, true);
  return new Blob([v], { type: "audio/wav" });
}
/** The message ready to play. As it came, if this browser can't open it that way. */
async function ready(c) {
  const bytes = Uint8Array.from(atob(c.audio), (x) => x.charCodeAt(0)), asIs = new Blob([bytes], { type: c.mime });
  try {
    const b = await Promise.race([new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes.buffer), new Promise((_, no) => setTimeout(no, 2000))]);
    const x = b.getChannelData(0).slice();
    for (let k = 1; k < b.numberOfChannels; k++) b.getChannelData(k).forEach((v, i) => { x[i] += v; });
    return wav(tidy(x, b.sampleRate), b.sampleRate);
  } catch { return asIs; }
}

/**
 * Plays messages in order, each once. on.can(): may it play now? If not, they wait. on.change(): something to redraw.
 * on.played(clip): it finished. on.say(words) as above.
 * Answers { add(clip), again(clip), pause(), clear(), playing(), waiting(), blocked() }.
 */
export function player(on) {
  const el = new Audio(), seen = new Set(), queue = [];
  let cur = null, finish = null, blocked = false, timer = null;
  el.setAttribute("playsinline", "");
  const soon = () => { clearTimeout(timer); timer = setTimeout(next, 700); };
  function next() {
    clearTimeout(timer);
    if (cur || blocked || !queue.length) return;
    if (!on.can()) return soon();
    const c = cur = queue.shift(); let url = null;
    const late = setTimeout(() => done("played"), (Number(c.secs) + 10) * 1000);   // never stuck behind one that won't finish
    // how: played, back (to the front of the queue, for later) or dropped
    const done = finish = (how) => {
      if (finish !== done) return;
      finish = cur = null; clearTimeout(late); el.onended = el.onerror = null; el.pause(); if (url) URL.revokeObjectURL(url);
      if (how === "back") queue.unshift(c);
      if (how === "played") on.played(c);
      on.change(); if (queue.length) soon();
    };
    el.onended = () => done("played");
    el.onerror = () => { on.say("A voice message couldn't be played on this device."); done("dropped"); };
    on.change();
    const play = () => { el.src = url = URL.createObjectURL(c.sound); return el.play(); };
    // Once it's ready it stays with the message, so a tap plays it there and then: an iPhone may allow sound only during the tap itself.
    (c.sound ? play() : ready(c).then((sound) => { c.sound = sound; if (finish === done) return play(); })).catch((e) => {
      if (finish !== done || e.name !== "NotAllowedError") return;   // a sound it can't play comes to onerror
      blocked = true; done("back");
      addEventListener("pointerup", () => { blocked = false; next(); on.change(); }, { once: true });   // the browser wants a tap first
    });
  }
  return {
    add(c) { if (seen.has(c.id)) return; seen.add(c.id); queue.push(c); on.change(); next(); },
    again(c) { queue.push(c); on.change(); next(); },
    pause: () => finish?.("back"),   // a call is coming in: it starts again afterwards
    clear() { queue.length = 0; finish?.("dropped"); on.change(); },
    playing: () => cur, waiting: () => queue.length, blocked: () => blocked,
  };
}
