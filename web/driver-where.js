// Where a passenger is, live, once they've said yes on their own phone: for finding them in a big car park or a shopping centre. For General
// Dispatcher's jobs until they're on board, and for someone who rang this driver from the WhatsApp map ("hail"), who has no job here: a card with
// where they were when they rang, on the map with a tap, and Accept or Reject, stays after the call until the driver has said (driver-line.js, which keeps track of who is waiting).
// It comes straight from General Dispatcher (action "spot"). Like the rest of a call it's only in this page's memory: never saved, never logged, never sent to CabDesk.

import { jobBox, jobGo } from "./driver-jobs.js";

const LIVE = 4000, QUIET = 12000, OLD = 60;   // seconds after which a place is shown as an old one
export const ago = (s) => s < 10 ? "just now" : s < 60 ? `${Math.floor(s / 10) * 10} seconds ago` : s < 120 ? "1 minute ago" : `${Math.floor(s / 60)} minutes ago`;
export const within = (m) => m < 1000 ? `Within about ${m <= 20 ? Math.max(5, Math.ceil(m / 5) * 5) : Math.ceil(m / 10) * 10} metres` : "Only a rough area";

/** x: { ask(line, action) → General Dispatcher's answer, jobs() → [{ id, line }] still to be picked up, now, esc, toast, beep(), maps(q), nav({ lat, lng, label } or { place }), show(list), look(at) → the map there, rang() → open the page with these cards, onCall(id) → the call is still on, decide(id, yes) → accept the trip or reject it, changed() } */
export function makeWhere(x) {
  const rang = new Map(), S = new Map();   // rang: id → { id, line, place, lat, lng, mins }. S: id → { spot, at (when the phone was there), next, asking }
  let off = false, drawn = "";
  const all = () => [...rang.values(), ...x.jobs().filter((j) => !rang.has(j.id))];
  const age = (s) => Math.max(0, (Date.now() - s.at) / 1000), has = (id) => S.get(id)?.spot ? S.get(id) : null;
  const words = (s) => `${within(s.spot.accuracy)}, ${ago(age(s))}${age(s) > OLD ? ". They may have moved" : ""}`;

  async function ask(t, action = "spot") {
    const s = S.get(t.id) ?? S.set(t.id, { spot: null, at: 0, next: 0 }).get(t.id);
    if (s.asking) return;
    s.asking = true;
    try {
      const { spot } = await x.ask(t.line, action), was = s.spot;
      if (S.get(t.id) !== s) return;
      s.spot = spot ?? null; s.at = spot ? Date.now() - spot.ago * 1000 : 0;
      if (!was !== !spot) { if (spot) x.beep(); x.toast(spot ? "The passenger is showing you where they are" : "The passenger has stopped sharing where they are"); x.changed(); }
    } catch (e) {
      if (e.status === 400) off = true;   // a General Dispatcher that doesn't know about this yet
      if (e.status === 404) S.delete(t.id);
    } finally { s.asking = false; s.next = Date.now() + (s.spot ? LIVE : QUIET); }
  }
  function tick() {
    const now = all(), ids = new Set(now.map((t) => t.id));
    for (const id of S.keys()) if (!ids.has(id)) S.delete(id);   // on board, over, or given back
    if (!off && !document.hidden) for (const t of now) if (Date.now() >= (S.get(t.id)?.next ?? 0)) ask(t);
    const list = now.filter((t) => has(t.id)).map((t) => { const s = has(t.id); return { id: t.id, lat: s.spot.lat, lng: s.spot.lng, accuracy: s.spot.accuracy, old: age(s) > OLD, title: `Passenger. ${words(s)}` }; });
    for (const el of document.querySelectorAll("[data-whereage]")) { const s = has(el.dataset.whereage); if (s && el.textContent !== words(s)) el.textContent = words(s); }
    const key = JSON.stringify(list); if (key !== drawn) { drawn = key; x.show(list); }
  }
  setInterval(tick, 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { for (const s of S.values()) s.next = 0; tick(); } });

  /** On a job's card, while they're sharing */
  const strip = (id, nav = true) => { const s = has(id); return !s ? "" : `<div class="msg">🧍 <b>The passenger is sharing where they are now</b><br><span data-whereage="${x.esc(id)}">${words(s)}</span></div>
    <div class="acts" style="justify-content:flex-start"><button class="btn alt sm" data-wheremap="${x.esc(id)}">See them on the map</button>${nav ? `<button class="btn alt sm" data-wherenav="${x.esc(id)}">Sat nav to them</button>` : ""}</div>`; };
  /** After the call, until they've said: small, like a job's box. While the call is on, the same buttons are in the call's own box. */
  const cards = () => [...rang.values()].filter((r) => !x.onCall(r.id)).reverse().map((r) => { const id = x.esc(r.id);
    return jobBox({ job: r.id, tone: "now", status: "Passenger who rang you", price: r.mins || "", route: { pickup: r.place }, facts: [r.place ? "" : "Their address isn't known"], extra: strip(r.id, false),
      go: `${jobGo("Reject", `data-whereno="${id}"`, false)}${jobGo("Accept trip", `data-whereyes="${id}"`)}`, foot: "Answer within 10 minutes of the call." }); }).join("");
  function wire(root) {
    const on = (name, f) => root.querySelectorAll(`[data-${name}]`).forEach((b) => b.onclick = () => f(b.dataset[name], b));
    on("wheremap", (id) => { const s = has(id); if (s) x.look(s.spot); });
    on("wherenav", (id) => { const s = has(id), place = rang.get(id)?.place; if (s) x.nav({ lat: s.spot.lat, lng: s.spot.lng, label: place || "Your passenger" }); else if (place) x.nav({ place }); });
    on("whereyes", (id, b) => { b.disabled = true; x.decide(id, true); }); on("whereno", (id, b) => { b.disabled = true; x.decide(id, false); });
  }
  return { cards, strip, wire, count: () => rang.size, tick,
    /** They're talking to someone who rang from the WhatsApp map, or were a moment ago. place: their street and postcode, if it's known. lat, lng: about where that is. mins: how far, in words */
    talking({ id, line, place, lat, lng, mins }) { rang.set(id, { id, line, place: place || "", lat, lng, mins }); if (!x.onCall(id)) x.rang(); x.changed(); tick(); },
    /** For the map: their address, and where they are now if they share it */
    find(id) { const r = rang.get(id), s = has(id)?.spot; return r?.place ? { place: r.place, at: s ? { lat: s.lat, lng: s.lng } : r.lat != null ? { lat: r.lat, lng: r.lng } : null } : null; },
    waits: (id) => rang.has(id),
    /** They've accepted or rejected, or the passenger isn't waiting any more. Accepted, the job's own card shows where the passenger is. */
    gone(id) { if (rang.delete(id)) { tick(); x.changed(); } } };
}
