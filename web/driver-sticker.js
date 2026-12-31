// A passenger scanned the sticker in the back of the cab (105): they want the translator, or they've sent where they're going.
// It comes to this driver alone. A ride never starts without the driver's tap: then the sat nav goes there and, off the rank, they're BUSY until they
// drop off (driver-trip.js). With another job on, a yes only sets the sat nav. The translator starts by itself when the passenger's phone is by the cab.
import { jobBox, jobGo } from "./driver-jobs.js";

/** x: { box, api, esc, toast, on() → signed in and open, waiting() → how many the server says there are, trip (driver-trip.js), job() → another job on, offer() → a job offer is on the screen: its seconds are running, so this waits,
 *  geocode(text), drive({lat, lng, label}), talk() → starts the translator, left() → the passenger got out, beep(), say(text), alert(title, body), keep (driver-keep.js), changed(), placed() } */
export function makeSticker(x) {
  // ride: the one that's on. tripped: driver-trip.js has it too, so when that ends, so does this
  // due: rides that have ended and still need a fare, or whose fare the passenger is looking at (112). Always empty while scans are off
  let due = [], shown = "", asks = [], busy = false, looking = null, told = new Set(), ride = null, tripped = x.keep.get("sticker")?.id ?? null;
  const top = () => asks.find((a) => a.status === "asked") ?? null;

  const look = () => looking ??= (async () => {
    if (!x.on()) return;
    const r = await x.api("asks_get"); if (busy) return;
    due = r.due ?? []; take(r.asks ?? []);
  })().catch(() => {}).finally(() => { looking = null; });
  function take(list) {
    const was = ride?.id; asks = list; ride = asks.find((a) => a.kind === "ride" && a.status === "on_board") ?? null;
    if (was && !ride) x.left();
    for (const a of asks) if (a.status === "asked" && !told.has(a.id)) { told.add(a.id); hear(a); }
    draw(); if (was !== ride?.id) x.changed();
  }
  function hear(a) {
    if (a.kind === "talk" && a.near) return void link(a);
    x.beep(); const words = a.kind === "talk" ? "A passenger wants the translator" : !a.to ? "Your passenger has scanned your sticker" : `Your passenger is going to ${a.to}`;
    x.say(words); x.alert(a.kind === "talk" ? "🌍 Translator" : "🚕 Passenger in the cab", words);
  }
  /** After each look at the server: anything new, and is the ride over? */
  function home() {
    if (ride && tripped === ride.id && !x.trip.on()) return void finish();
    if (x.on() && (x.waiting() > 0 || asks.length || due.length)) look();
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
    if (!a.to) return x.toast(job ? "Noted. Ask your passenger where they're going" : "The ride has started. Tap Passenger dropped off at the end");
    const p = a.lat != null ? { lat: a.lat, lng: a.lng, label: a.to } : await x.geocode(a.to).then((g) => g && { lat: g.lat, lng: g.lng, label: a.to }).catch(() => null);
    if (!job && p && await x.trip.begin(p)) { tripped = a.id; x.keep.set("sticker", { id: a.id }); }
    if (p) x.drive(p); else x.toast("Can't find that address on the map. Ask your passenger for the postcode.", true);
  });
  async function finish() { const a = ride; if (!a || busy) return; ride = null; tripped = null; x.keep.drop("sticker"); await act(() => set(a, "done")); x.left(); x.changed(); }

  // ---------- the fare, once they've been dropped off ----------
  const owing = () => due.find((d) => d.state !== "wait") ?? null;
  function fareBox(d) {
    const b = x.box, now = `${d.id}.${d.state}`; b.hidden = false;
    if (shown !== now) {      // drawn once, so what the driver is typing stays
      shown = now;
      b.innerHTML = `<small>${d.to ? `Ride to ${x.esc(d.to)}` : "Ride from your cab sticker"}</small><b>${d.state === "wrong" ? "Your passenger says the fare isn't right" : "What was the fare?"}</b>
        <label class="f" style="margin-top:8px">Fare in pounds, without a tip<input id="scanfare" inputmode="decimal" autocomplete="off" maxlength="7" placeholder="0.00" value="${d.pence ? (d.pence / 100).toFixed(2) : ""}" style="font-size:24px;min-height:56px"></label>
        <p>Your passenger gets the receipt on their phone.</p><div class="tpb"><button class="btn brick" data-fare="cash">Paid cash</button><button class="btn brick" data-fare="card">Paid by card</button></div><button class="btn alt" data-fare="" style="width:100%;margin-top:10px">Not now</button>`;
      b.querySelectorAll("[data-fare]").forEach((el) => { el.onclick = () => fare(d, el.dataset.fare); });
      x.placed();
    }
    b.querySelectorAll("button").forEach((el) => { el.disabled = busy; });
  }
  function fare(d, paid) {
    const typed = x.box.querySelector("#scanfare").value.trim().replace(/^£/, ""), pence = /^\d{1,4}(\.\d{1,2})?$/.test(typed) ? Math.round(Number(typed) * 100) : 0;
    if (paid && pence < 100) return x.toast("Type the fare first, such as 18.40", true);
    return act(async () => {
      const r = await x.api("asks_fare", { id: d.id, fare_pence: paid ? pence : null, paid: paid || null }); due = due.filter((e) => e !== d); shown = "";
      if (paid) x.toast(r.receipt ? "Saved. Your passenger has the receipt" : "Saved, but the receipt couldn't be made. You can make it in the Me tab.", !r.receipt);
    });
  }

  function draw() {
    const a = top(), b = x.box, owed = !a && !x.offer() && owing(); if (owed) return fareBox(owed);
    shown = ""; b.hidden = !a || x.offer() || (a.kind === "talk" && a.near && busy); if (b.hidden) { b.innerHTML = ""; return; }
    const talk = a.kind === "talk", job = !talk && x.job(), far = a.near ? "" : `<p class="chk">⚠ Not checked that this phone is in your cab. Is it your passenger?</p>`;
    b.innerHTML = `<small>From your cab sticker</small><b>${talk ? "🌍 Your passenger wants the translator" : ride ? "New destination?" : a.to ? "Your passenger is going to" : "Start this ride?"}</b>${talk || !a.to ? "" : `<div class="to">${x.esc(a.to)}</div>`}${far}
      ${talk ? "" : !a.to ? `<p>They haven't said where to, so please ask them. You stay ON: tap BUSY if you don't want jobs.</p>` : `<p>${job ? "You have a job on, so Yes only sets the sat nav." : "On the meter, as usual. Yes starts the sat nav."}</p>`}<div class="tpb"><button class="btn alt" data-ask="no">No</button><button class="btn brick" data-ask="yes">Yes</button></div>`;
    b.querySelectorAll("[data-ask]").forEach((el) => { el.disabled = busy; el.onclick = () => (el.dataset.ask === "yes" ? yes : no)(a); });
    x.placed();
  }

  /** The ride that's on, for a driver whose firms don't have trips on (087): otherwise its own card is there. */
  const card = () => !ride || x.trip.on() ? "" : jobBox({ job: "sticker", cls: "linejob", attrs: `id="stickercard"`, status: "Passenger on board", tone: "now", from: "From your cab sticker", facts: [ride.to ? `To ${ride.to}` : "They'll tell you where to"], go: jobGo("Passenger dropped off", "data-askend") });
  const wire = (root) => root.querySelectorAll("[data-askend]").forEach((b) => { b.onclick = () => { b.disabled = true; finish(); }; });
  return { look, home, draw, card, wire, on: () => !!ride };
}
