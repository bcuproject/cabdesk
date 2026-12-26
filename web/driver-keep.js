// What only this device knows, kept so that a flat battery loses nothing: the place in the sat nav, a tap that hasn't got through, a payment
// under way. Everything else (jobs and their steps, ON / BUSY / OFF, offers, calls, trips) is on a server and comes back from there.
// A power cut gives no warning, so each thing is saved as it changes. localStorage is written to the disk some seconds later, and would lose the
// last few: this is IndexedDB, asking for each write to be on the disk ("strict") before it counts as done.
// No passenger's name, number or notes, and no address of a job: a job is kept as its id, and the rest is asked for again.

const DB = "cabdesk-keep", STORE = "now";

/** Opens it and reads what's there. With the app open twice (two tabs), only one of them keeps and brings back; the other gets an empty one until that closes. */
export async function openKeep({ idb = globalThis.indexedDB, locks = globalThis.navigator?.locks, wait = 1000 } = {}) {
  let db = null, mine = !locks;
  const now = new Map(), soon = (p) => Promise.race([p, new Promise((ok) => setTimeout(ok, wait, null))]);   // never holds up the app
  const got = locks && new Promise((ok) => { locks.request(DB, () => { mine = true; ok(); return new Promise(() => {}); }).catch(() => ok()); });
  const box = (mode) => db.transaction(STORE, mode, { durability: "strict" }).objectStore(STORE);
  try {
    await soon(got);
    const first = mine;
    db = await soon(new Promise((ok) => {
      const r = idb.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => ok(r.result); r.onerror = r.onblocked = () => ok(null);
    }));
    if (db && first) await soon(new Promise((ok) => { const r = box("readonly").openCursor(); r.onsuccess = () => { const c = r.result; if (!c) return ok(); now.set(c.key, c.value); c.continue(); }; r.onerror = () => ok(); }));
  } catch { db = null; }   // private browsing, or no room: it works as before, and forgets
  const write = (f) => { if (db && mine) try { f(box("readwrite")); } catch {} };
  return {
    get: (key) => now.get(key) ?? null,
    set(key, value) { now.set(key, value); write((b) => b.put(value, key)); },
    drop(key) { if (now.delete(key)) write((b) => b.delete(key)); },
    /** Signed out, or someone else is signing in */
    clear() { now.clear(); write((b) => b.clear()); },
  };
}

// ---------- taps that haven't got through ----------
// Arrived, Passenger on board, Done: kept from the tap until the server has it, so no signal or a power cut doesn't lose it.
const LATE = 10 * 60000, KEPT = 12 * 36e5;   // "on my way" and "arrived" tell the passenger something about now, so an old one isn't sent
export function makeTaps(keep, clock = Date.now) {
  const all = () => keep.get("taps") ?? {};
  const save = (t) => (Object.keys(t).length ? keep.set("taps", t) : keep.drop("taps"));
  return {
    all, get: (id) => all()[id] ?? null,
    set: (id, to, more = {}) => save({ ...all(), [id]: { ...more, to, at: clock() } }),
    drop(id) { const { [id]: gone, ...rest } = all(); if (gone) save(rest); },
    /** Too old to send by itself */
    late: (tap) => clock() - tap.at > (["on_way", "arrived"].includes(tap.to) ? LATE : KEPT),
  };
}
