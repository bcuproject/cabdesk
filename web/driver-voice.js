// The sat-nav's voice. One direction at a time: the next one waits for the last word of this one, and is worked out afresh
// when its turn comes, so it's never out of date. If the turn has gone by then, it isn't said at all. Directions also wait
// for a call, the walkie-talkie, the radio and the translator. They go before a job, a train or the tour being read out.
const RECENT = 15000;   // the same turn isn't said again this soon (a new route often starts with the turn just said)
const KEEP = 60000;     // anything else, like a train alert, is dropped if it can't be said within this

/** x: { say(text) → "cut" if something stopped it, hush(), busy(): something matters more, speaking(): any voice is going } */
export function makeDirections(x) {
  let now = null, turn = null, note = null, timer = null, done = new Map();
  const soon = (ms = 150) => { clearTimeout(timer); timer = turn || note ? setTimeout(look, ms) : null; };
  function look() {
    if (turn && !turn.words()) turn = null;
    if (note && Date.now() - note.at > KEEP) note = null;
    if (!now && !x.busy()) {
      if (turn) { const j = turn; turn = null; read(j); }
      else if (note && !x.speaking()) { const j = note; note = null; read(j); }
    }
    soon();
  }
  async function read(j) {
    now = j; if (j.key) done.set(j.key, Date.now());
    const how = await Promise.resolve(x.say(j.words())).catch(() => {});
    if (now !== j) return;   // stopped meanwhile
    now = null;
    if (how === "cut" && !j.again) { j.again = true; if (j.key) turn ??= j; else note ??= j; }   // once more, if it's still right
    soon(250);
  }
  return {
    /** key: which turn it is. words(): what to say now, or null if it's too late. */
    turn(key, words) {
      const same = [now, turn].find((j) => j?.key === key);
      if (same) { same.words = words; return; }
      if (Date.now() - (done.get(key) ?? -Infinity) < RECENT) return;
      turn = { key, words };
      if (now && !now.key) x.hush();   // a train alert makes way, and is said afterwards
      look();
    },
    /** Something that isn't a direction: it waits until nothing else is being said */
    note(text) { note = { at: Date.now(), words: () => text }; look(); },
    busy: () => !!now, waiting: () => !!turn,
    /** Something more important may have started */
    check() { if (now && x.busy()) x.hush(); },
    clear() { turn = note = null; done = new Map(); clearTimeout(timer); if (now) { now = null; x.hush(); } },
  };
}

// ---------- which voice (ranked the way the BCU driver app does it) ----------
const NATURAL = /natural|neural|premium|enhanced|plus|siri/i, DECENT = /google|samantha|karen|moira|tessa|serena|catherine|arthur|oliver|daniel|sonia|ryan|libby/i;
const ROUGH = /compact|eloquence|espeak|robot|trinoids|maisie/i;   // robotic, or (Maisie) a child's voice
const tag = (l) => l.replace("_", "-").toLowerCase(), short = (l) => tag(l).split("-")[0];
/** Higher sounds more human */
const score = (v) => (NATURAL.test(v.name) ? 120 : DECENT.test(v.name) ? 60 : 0) + (tag(v.lang) === "en-gb" ? 30 : 0) + (v.localService ? 15 : 0) - (ROUGH.test(v.name) ? 80 : 0);
/** The English voices, best first */
export const rankVoices = (voices) => voices.filter((v) => short(v.lang) === "en").sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
/** The voice for a direction: the driver's pick if it's still there, or the best. */
export const navVoice = (voices, picked = "") => voices.find((v) => v.name === picked) ?? rankVoices(voices)[0] ?? null;
/** The device's own voice for a language, for everything else that's read out (nothing is sent anywhere) */
export function ownVoice(voices, lang) {
  const same = voices.filter((v) => tag(v.lang) === tag(lang));
  return same.find((v) => v.localService) ?? same[0] ?? voices.find((v) => short(v.lang) === short(lang)) ?? null;
}
