// "Answer" or "reject", said out loud while a passenger's call rings, so a driver doesn't have to touch the screen. "Accept" or "reject" for a job offer, once it
// has been read out: there's no ringing then, so it listens until they've said it or the offer is over. Off until it's
// switched on in Me, on this device. It listens only at those times, and with the app on the screen: a page behind another app
// can't use the microphone. It can't hear over the ringing, so it takes turns: a ring, a short low note, then a few seconds of quiet to listen in.
// If they're still talking when a turn is up, it hears them out. What came of it is said out loud too, as they're not looking at the screen.
// Only the command by itself counts. "I'll answer that later", from a passenger, doesn't.
// In a browser its own speech recognition does the listening, and Chrome's sends the sound to Google. The Android app asks for the
// tablet's own, which stays on the tablet if it has one (CabAudio.listen). Nothing that's heard is kept or sent to CabDesk.
import { askMic, cue, ring } from "./app-call.js";
const KEY = "cabdesk.callVoice", TURN = 6000, MORE = 2500, RETRY = 6000, RING = 1100, SURE = 600, SAYING = 7000;
const EXTRA = "(?: (?:it|that|this|the|phone|call|job|booking|offer|trip|now|please|answer|accept|reject|decline))*$";
// What a recogniser makes of the two words in a noisy cab. Still only by themselves, and only while a call rings.
const HEARD = [[/\b(?:and sir|an sir|hand sir|ansa|anser|hansa|ancer|answering|the answer)\b/g, "answer"], [/\b(?:i accept|except|exept|accepting)\b/g, "accept"], [/\b(?:re ject|regect|eject|rejecting|i reject)\b/g, "reject"]];
const YES = new RegExp(`^(?:(?:yes|ok|okay|please) )*(?:answer(?:ed|s)?|accept(?:ed|s)?|pick up)${EXTRA}`), NO = new RegExp(`^(?:(?:no|please) )*(?:reject(?:ed|s)?|decline(?:d|s)?)${EXTRA}`);

/** What they said → "yes", "no", or null for anything else. Both at once is neither. */
export function meant(text) {
  let t = String(text ?? "").toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim(); for (const [a, b] of HEARD) t = t.replace(a, b);
  const y = /\b(?:answer|accept|pick up)/.test(t), n = /\b(?:reject|decline)/.test(t);
  return y && n ? null : YES.test(t) ? "yes" : NO.test(t) ? "no" : null;
}
/** The recogniser gives its best guess first, then others. The first one that's a command decides. */
const among = (texts) => texts.map(meant).find(Boolean) ?? null;
/** For a job, all its guesses must agree: if any of them has the other word, or has "accept" as part of something else ("I can't accept"), it's nothing. A word that only sounds like it ("acceptance", "exception") doesn't count against it */
export const sureOf = (texts) => { const m = among(texts); return m && texts.every((t) => { const o = meant(t); return o ? o === m : !/\b(?:(?:accept|answer|except|reject|decline)(?:s|ed|d|ing)?|not|no|never|don'?t|can'?t|won'?t|cannot)\b/i.test(String(t ?? "").replace(/’/g, "'")); }) ? m : null; };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** x: { ca: the Android app's CabAudio, or null, native: it's one of our apps, say(text), hush(), hidden(), speaking(): something is being said } */
export function makeEars(x) {
  const Rec = x.native ? null : globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
  let now = null, last = Promise.resolve();   // now: the call that's ringing. last: until the microphone has been let go of
  const able = () => !!(x.native ? x.ca : Rec), on = () => { try { return able() && localStorage.getItem(KEY) === "1"; } catch { return false; } };
  const hint = () => !now ? "" : now.deaf ? `Voice isn't working just now. Tap to ${now.yes}.` : `${now.open && now.missed ? "Didn't catch that. Say just" : now.open ? "Listening: say" : "You can say"} "${now.yes}" or "${now.no}"`;
  const show = () => document.querySelectorAll("[data-ear]").forEach((el) => { el.textContent = hint(); });   // only the words: the buttons must stay put under a finger

  /** Listens once. heard(texts, final). → { done: how it ended ("", "bad" if it didn't work, or "never" if it isn't allowed), talking(): someone is, end(): stop, but say what was heard, stop() } */
  function listen(heard) {
    if (x.native) return { done: x.ca.listen({ lang: "en-GB" }).then((r) => { heard([r?.text], true); return ""; }, () => "bad"), talking: () => false, end: () => x.ca.endListen().catch(() => {}), stop: () => x.ca.endListen().catch(() => {}) };
    const r = new Rec(); let how = "", talking = false;
    Object.assign(r, { lang: "en-GB", interimResults: true, maxAlternatives: 5 });
    r.onspeechstart = () => { talking = true; }; r.onspeechend = () => { talking = false; };
    r.onresult = (e) => { const all = [...e.results], end = all.pop(), before = all.map((p) => p[0].transcript).join(" "); heard([...end].map((a) => `${before} ${a.transcript}`), false); };   // "final" can't be relied on: Chrome on Android says it too soon
    r.onerror = (e) => { if (["not-allowed", "service-not-allowed"].includes(e.error)) how = "never"; else if (!["no-speech", "aborted"].includes(e.error)) how = "bad"; };
    const done = new Promise((ok) => { r.onend = () => ok(how); try { r.start(); } catch { ok("bad"); } });
    return { done, talking: () => talking, end: () => { try { r.stop(); } catch {} }, stop: () => { try { r.abort(); } catch {} } };
  }
  /** One turn of listening → "yes", "no", null for nothing, "bad" or "never" */
  async function turn(c) {
    let word = null, sure = null, got, ends = 0; const said = new Promise((ok) => { got = ok; });
    const ear = c.ear = listen((texts, final) => { clearTimeout(sure); word = (c.sure ? sureOf : among)(texts); if (texts.some((t) => String(t ?? "").trim())) c.other = !word; if (word) sure = setTimeout(got, final ? 0 : SURE, word); });   // more words may follow, and then it wasn't a command
    last = ear.done; c.open = true; show();
    const late = new Promise((ok) => { ends = setTimeout(ok, TURN); }).then(async () => { for (const end = Date.now() + MORE; ear.talking() && !word && Date.now() < end;) await wait(100);
      if (word) { await wait(SURE); return word; } ear.end(); await Promise.race([ear.done, wait(1500)]); return word; });
    const how = await Promise.race([said, ear.done.then((w) => word ?? (w || null)), late]);
    clearTimeout(ends); clearTimeout(sure); ear.stop(); c.open = false; c.ear = null; show();
    return how;
  }

  /** Says something between the rings → false if the ringing was stopped meanwhile */
  async function tell(c, text) {
    c.saying = true; await Promise.race([Promise.resolve(x.say(text)).catch(() => {}), wait(SAYING)]);
    if (now !== c) return false; x.hush(); c.saying = false; await wait(250); return now === c;
  }
  /** What came of it, out loud, for a driver who isn't looking. Only with the switch on */
  const report = (text) => { if (on()) Promise.resolve(x.say(text)).catch(() => {}); };

  /** Rings, says who it is, and listens, until it's stopped or they've said it. o: { words, yes(), no(), job: it's a job offer, already read out, so no ringing } → how to stop it, as ring() gives. */
  function start(o) {
    stop(); const c = now = { yes: o.job ? "accept" : "answer", no: "reject", sure: !!o.job, deaf: false, never: false, open: false, other: false, missed: false, ear: null, quiet: null, saying: false }, live = () => now === c; let first = !o.job, note = true, bad = 0, retry = 0;
    (async () => {
      while (live()) {
        if (!o.job) { c.quiet = ring(true); await wait(RING); if (!live()) return; c.quiet(); c.quiet = null; }
        if (c.never || x.hidden() || Date.now() < retry) { await wait(1900); continue; }   // the ordinary ringing
        if (first) {   // the words must be over before it listens, or it would hear itself
          first = false; if (!await tell(c, `${o.words} Say ${c.yes}, or ${c.no}.`)) return;
        }
        else if (c.other && !c.missed && !(o.job && x.speaking?.())) {   // someone spoke, but it wasn't the word: say so, once
          c.missed = note = true; if (!await tell(c, `${o.job ? "Please say" : "Say"} ${c.yes}, or ${c.no}.`)) return;
        }
        c.other = false; if (!o.job || note) { cue(); note = false; } await wait(200); if (!live()) return;
        const from = Date.now(), how = await turn(c); if (!live()) return;
        if (how === "yes" || how === "no") { stop(); return void o[how](); }
        const took = Date.now() - from;   // over at once with nothing heard: Android's way of saying that it can't
        c.never = how === "never"; bad = (how === "bad" || took < 500) && !x.hidden() ? bad + 1 : 0;
        if (c.never || bad > 1) { c.deaf = true; retry = Date.now() + RETRY; } else if (!bad) c.deaf = false; show();   // a bad signal may pass, so it tries again after a few ordinary rings
        if (took < 1900 && !(o.job && c.other)) await wait(o.job && !c.deaf ? 300 : 1900 - took);
      }
    })();
    return () => { if (live()) stop(); };
  }
  function stop() { const c = now; if (!c) return; now = null; c.quiet?.(); if (c.saying) x.hush(); c.ear?.stop(); show(); }
  /** Before a call takes the microphone: until the listening has let go of it */
  const free = () => Promise.race([last, wait(1200)]);
  async function set(yes) { if (yes) await askMic(); try { localStorage.setItem(KEY, yes ? "1" : "0"); } catch {} }
  return { able, on, set, start, hint, free, report, busy: () => !!now };
}
