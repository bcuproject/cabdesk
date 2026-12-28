// "Answer" or "reject", said out loud while a passenger's call rings, so a driver doesn't have to touch the screen. Off until it's
// switched on in Me, on this device. It listens only while a call is ringing and the app is on the screen: a page behind another app
// can't use the microphone. It can't hear over the ringing, so it takes turns: a ring, then a few seconds of quiet to listen in.
// Only the command by itself counts. "I'll answer that later", from a passenger, doesn't.
// In a browser its own speech recognition does the listening, and Chrome's sends the sound to Google. The Android app asks for the
// tablet's own, which stays on the tablet if it has one (CabAudio.listen). Nothing that's heard is kept or sent to CabDesk.
import { askMic, ring } from "./app-call.js";
const KEY = "cabdesk.callVoice", TURN = 6000, RING = 1100, SURE = 600, SAYING = 7000;
const EXTRA = "(?: (?:it|that|this|the|phone|call|now|please|answer|accept|reject|decline))*$";
const YES = new RegExp(`^(?:(?:yes|ok|okay|please) )*(?:answer(?:ed|s)?|accept(?:ed|s)?|pick up)${EXTRA}`), NO = new RegExp(`^(?:(?:no|please) )*(?:reject(?:ed|s)?|decline(?:d|s)?)${EXTRA}`);

/** What they said → "yes", "no", or null for anything else. Both at once is neither. */
export function meant(text) {
  const t = String(text ?? "").toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim(), y = /\b(?:answer|accept|pick up)/.test(t), n = /\b(?:reject|decline)/.test(t);
  return y && n ? null : YES.test(t) ? "yes" : NO.test(t) ? "no" : null;
}
/** The recogniser gives its best guess first, then others. The first one that's a command decides. */
const among = (texts) => texts.map(meant).find(Boolean) ?? null;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** x: { ca: the Android app's CabAudio, or null, native: it's one of our apps, say(text), hush(), hidden() } */
export function makeEars(x) {
  const Rec = x.native ? null : globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
  let now = null, last = Promise.resolve();   // now: the call that's ringing. last: until the microphone has been let go of
  const able = () => !!(x.native ? x.ca : Rec), on = () => { try { return able() && localStorage.getItem(KEY) === "1"; } catch { return false; } };
  const hint = () => !now ? "" : now.deaf ? "Voice isn't working just now. Tap to answer." : now.open ? "Listening: say \"answer\" or \"reject\"" : "You can say \"answer\" or \"reject\"";
  const show = () => document.querySelectorAll("[data-ear]").forEach((el) => { el.textContent = hint(); });   // only the words: the buttons must stay put under a finger

  /** Listens once. heard(texts, final). → { done: how it ended ("", or "bad" if it can't be used), stop() } */
  function listen(heard) {
    if (x.native) return { done: x.ca.listen({ lang: "en-GB" }).then((r) => { heard([r?.text], true); return ""; }, () => "bad"), stop: () => x.ca.endListen().catch(() => {}) };
    const r = new Rec(); let how = "";
    Object.assign(r, { lang: "en-GB", interimResults: true, maxAlternatives: 3 });
    r.onresult = (e) => { const all = [...e.results], end = all.pop(), before = all.map((p) => p[0].transcript).join(" "); heard([...end].map((a) => `${before} ${a.transcript}`), false); };   // "final" can't be relied on: Chrome on Android says it too soon
    r.onerror = (e) => { if (!["no-speech", "aborted"].includes(e.error)) how = "bad"; };
    const done = new Promise((ok) => { r.onend = () => ok(how); try { r.start(); } catch { ok("bad"); } });
    return { done, stop: () => { try { r.abort(); } catch {} } };
  }
  /** One turn of listening → "yes", "no", null for nothing, or "bad" */
  async function turn(c) {
    let word = null, sure = null, got, ends = 0; const said = new Promise((ok) => { got = ok; });
    const ear = c.ear = listen((texts, final) => { clearTimeout(sure); word = among(texts); if (word) sure = setTimeout(got, final ? 0 : SURE, word); });   // more words may follow, and then it wasn't a command
    last = ear.done; c.open = true; show();
    const late = new Promise((ok) => { ends = setTimeout(ok, TURN); }).then(async () => { if (word) { await wait(SURE); return word; } ear.stop(); await Promise.race([ear.done, wait(1500)]); return word; });
    const how = await Promise.race([said, ear.done.then((w) => word ?? (w || null)), late]);
    clearTimeout(ends); clearTimeout(sure); ear.stop(); c.open = false; c.ear = null; show();
    return how;
  }

  /** Rings, says who it is, and listens, until it's stopped or they've said it. o: { words, yes(), no() } → how to stop it, as ring() gives. */
  function start(o) {
    stop(); const c = now = { deaf: false, open: false, ear: null, quiet: null, saying: false }, live = () => now === c; let first = true, bad = 0;
    (async () => {
      while (live()) {
        c.quiet = ring(true); await wait(RING); if (!live()) return; c.quiet(); c.quiet = null;
        if (c.deaf || x.hidden()) { await wait(1900); continue; }   // the ordinary ringing
        if (first) {   // the words must be over before it listens, or it would hear itself
          first = false; c.saying = true; await Promise.race([Promise.resolve(x.say(`${o.words} Say answer, or reject.`)).catch(() => {}), wait(SAYING)]);
          if (!live()) return; x.hush(); c.saying = false; await wait(250); if (!live()) return;
        }
        const from = Date.now(), how = await turn(c); if (!live()) return;
        if (how === "yes" || how === "no") { stop(); return void o[how](); }
        const took = Date.now() - from;   // over at once with nothing heard: Android's way of saying that it can't
        bad = (how === "bad" || took < 500) && !x.hidden() ? bad + 1 : 0; if (bad > 1) { c.deaf = true; show(); }
        if (took < 1900) await wait(1900 - took);
      }
    })();
    return () => { if (live()) stop(); };
  }
  function stop() { const c = now; if (!c) return; now = null; c.quiet?.(); if (c.saying) x.hush(); c.ear?.stop(); show(); }
  /** Before a call takes the microphone: until the listening has let go of it */
  const free = () => Promise.race([last, wait(1200)]);
  async function set(yes) { if (yes) await askMic(); try { localStorage.setItem(KEY, yes ? "1" : "0"); } catch {} }
  return { able, on, set, start, hint, free, busy: () => !!now };
}
