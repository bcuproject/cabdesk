// A passenger scanned the sticker in the back of the cab (105): they want the translator, or they've sent where they're going.
// It comes to this driver alone. A ride never starts without the driver's tap: then the sat nav goes there and, off the rank, they're BUSY until they
// drop off (driver-trip.js). With another job on, a yes only sets the sat nav. The translator starts by itself when the passenger's phone is by the cab.
import { jobBox, jobGo } from "./driver-jobs.js";

/** x: { box, api, esc, toast, on() → signed in and open, waiting() → how many the server says there are, trip (driver-trip.js), job() → another job on, offer() → a job offer is on the screen: its seconds are running, so this waits,
 *  geocode(text), drive({lat, lng, label}), talk() → starts the translator, left() → the passenger got out, beep(), say(text), alert(title, body), keep (driver-keep.js), changed(), placed() } */
export function makeSticker(x) {
  // ride: the one that's on. tripped: driver-trip.js has it too, so when that ends, so does this
  let asks = [], busy = false, looking = null, told = new Set(), ride = null, tripped = x.keep.get("sticker")?.id ?? null;
  const top = () => asks.find((a) => a.status === "asked") ?? null;

  const look = () => looking ??= (async () => {
    if (!x.on()) return;
    const r = await x.api("asks_get"); if (busy) return;
    take(r.asks ?? []);
  })().catch(() => {}).finally(() => { looking = null; });
  function take(list) {
    const was = ride?.id; asks = list; ride = asks.find((a) => a.kind === "ride" && a.status === "on_board") ?? null;
    if (was && !ride) x.left();
    for (const a of asks) if (a.status === "asked" && !told.has(a.id)) { told.add(a.id); hear(a); }
    draw(); if (was !== ride?.id) x.changed();
  }
  function hear(a) {
    if (a.kind === "talk" && a.near) return void link(a);
    x.beep(); const words = a.kind === "talk" ? "A passenger wants the translator" : `Your passenger is going to ${a.to}`;
    x.say(words); x.alert(a.kind === "talk" ? "🌍 Translator" : "🚕 Passenger in the cab", words);
  }
  /** After each look at the server: anything new, and is the ride over? */
  function home() {
    if (ride && tripped === ride.id && !x.trip.on()) return void finish();
    if (x.on() && (x.waiting() > 0 || asks.length)) look();
  }

  const set = async (a, to) => { const r = await x.api("asks_set", { id: a.id, to }); if (r.status !== to) throw new Error("The passenger's request has ended."); };
  async function act(f) {
    if (busy) return; busy = true; draw();
    try { await f(); } catch (e) { x.toast(e.message || "That didn't go through. Try again.", true); } finally { busy = false; await looking; await look(); draw(); }
  }
  const link = (a) => act(async () => { await x.talk(); await set(a, "linked"); x.beep(); x.toast("The translator is on for your passenger"); });
  const no = (a) => act(() => set(a, "no"));
  const yes = (a) => a.kind === "talk" ? link(a) : act(async () => {
    const job = x.job(); await set(a, job ? "noted" : "on_board");
    const p = a.lat != null ? { lat: a.lat, lng: a.lng, label: a.to } : await x.geocode(a.to).then((g) => g && { lat: g.lat, lng: g.lng, label: a.to }).catch(() => null);
    if (!job && p && await x.trip.begin(p)) { tripped = a.id; x.keep.set("sticker", { id: a.id }); }
    if (p) x.drive(p); else x.toast("Can't find that address on the map. Ask your passenger for the postcode.", true);
  });
  async function finish() { const a = ride; if (!a || busy) return; ride = null; tripped = null; x.keep.drop("sticker"); await act(() => set(a, "done")); x.left(); x.changed(); }

  function draw() {
    const a = top(), b = x.box; b.hidden = !a || x.offer() || (a.kind === "talk" && a.near && busy); if (b.hidden) { b.innerHTML = ""; return; }
    const talk = a.kind === "talk", job = !talk && x.job(), far = a.near ? "" : `<p class="chk">⚠ Not checked that this phone is in your cab. Is it your passenger?</p>`;
    b.innerHTML = `<small>From your cab sticker</small><b>${talk ? "🌍 Your passenger wants the translator" : ride ? "New destination?" : "Your passenger is going to"}</b>${talk ? "" : `<div class="to">${x.esc(a.to)}</div>`}${far}
      ${talk ? "" : `<p>${job ? "You have a job on, so Yes only sets the sat nav." : "On the meter, as usual. Yes starts the sat nav."}</p>`}<div class="tpb"><button class="btn alt" data-ask="no">No</button><button class="btn brick" data-ask="yes">Yes</button></div>`;
    b.querySelectorAll("[data-ask]").forEach((el) => { el.disabled = busy; el.onclick = () => (el.dataset.ask === "yes" ? yes : no)(a); });
    x.placed();
  }

  /** The ride that's on, for a driver whose firms don't have trips on (087): otherwise its own card is there. */
  const card = () => !ride || x.trip.on() ? "" : jobBox({ job: "sticker", cls: "linejob", attrs: `id="stickercard"`, status: "Passenger on board", tone: "now", from: "From your cab sticker", facts: [`To ${ride.to}`], go: jobGo("Passenger dropped off", "data-askend") });
  const wire = (root) => root.querySelectorAll("[data-askend]").forEach((b) => { b.onclick = () => { b.disabled = true; finish(); }; });
  return { look, home, draw, card, wire, on: () => !!ride };
}
