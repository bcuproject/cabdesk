// A passenger off the rank (087). There's no booking, but the driver types where they're going into the sat nav. One tap says that a
// passenger is on board: until they're dropped off the driver is BUSY, and can be rung for a follow-on job (085) near that place.
// Nothing changes unless they tap: a place in the sat nav may be home, a rank or a break. CabDesk keeps the trip and says when it's over.
// This page moves its end on while the cab gets nearer, so a page that's closed, or a driver who forgets, isn't left BUSY.
import { milesToGo } from "./driver-arrive.js";
import { jobBox, jobGo } from "./driver-jobs.js";

const ASK = 45000;       // how long the question stays
const THERE = 150;       // metres from the place that count as being there
const LEFT = 120;        // seconds the trip has left once there: time to pay and get out
const MORE = 600;        // and after "Not yet"
const AGAIN = 300000;    // how often its end is moved on
const R = 6371000, rad = (d) => d * Math.PI / 180;
const metres = (a, b) => Math.hypot(rad(b.lng - a.lng) * Math.cos(rad((a.lat + b.lat) / 2)), rad(b.lat - a.lat)) * R;
/** How long a drive may take before the trip ends by itself, in seconds: slow London traffic (9 mph as the crow flies), and 15 minutes. */
export const longest = (m) => Math.round(900 + m / 4);

/** x: { box, api, esc, toast, homes(), where() → {lat, lng} or null, jobs() → any job or call going on, next() → is a follow-on job waiting, done(home), placed(), keep (driver-keep.js: the place as typed, on this device only) } */
export function makeTrip(x) {
  // to: the place as typed, only in this page. there: said to be at the place. held: they tapped Not yet.
  let to = null, there = false, held = false, best = Infinity, told = 0, busy = false, was = false, asking = null, timer = null;
  const now = () => x.homes().map((h) => (h.lines?.agreed ? h.lines.trip : null)).find((t) => t && new Date(t.until) > Date.now()) ?? null;
  const on = () => !!now();
  const can = () => on() || (x.homes().some((h) => h.lines?.agreed && h.lines.trips && h.status === "available") && !x.homes().some((h) => h.busy) && !x.jobs());

  const firms = () => x.homes().filter((h) => h.lines?.agreed && h.lines.trips).map((h) => h.company).join(" and ");

  async function send(trip) { busy = true; try { const d = await x.api("line_trip", { trip }); was = on(); told = Date.now(); x.done(d); return d.ok === true; } finally { busy = false; } }
  const far = (p) => { const c = x.where(); return c ? metres(c, p) : null; };

  // ---------- the question, over the map ----------
  /** The sat nav was given a place by hand. */
  function ask(p) {
    if (!can()) return shut();
    asking = p; clearTimeout(timer); timer = setTimeout(shut, ASK); draw();
  }
  function shut() { clearTimeout(timer); asking = null; draw(); }
  function draw() {
    const b = x.box, bar = !asking && there && !held && on(); b.hidden = !asking && !bar; if (b.hidden) { b.innerHTML = ""; return; }
    b.innerHTML = bar ? `<b>Passenger dropped off?</b><p>If you don't tap, this trip ends by itself in 2 minutes.</p><div class="tpb"><button class="btn alt" data-tp="wait">Not yet</button><button class="btn brick" data-tp="end">Dropped off</button></div>`
      : on() ? `<b>Same passenger, new destination?</b><div class="tpb"><button class="btn alt" data-tp="end">No, dropped off</button><button class="btn brick" data-tp="yes">Yes</button></div>`
      : `<b>Passenger on board?</b><p>Yes makes you BUSY until you drop off. ${x.esc(firms())} is told roughly where that is, so you can be rung for a follow-on job near there.</p><div class="tpb"><button class="btn alt" data-tp="no">No</button><button class="btn brick" data-tp="yes">Yes</button></div>`;
    b.querySelectorAll("[data-tp]").forEach((el) => { el.onclick = () => ({ yes, no: shut, end, wait: wait_ })[el.dataset.tp](el); });
    x.placed();
  }
  async function act(el, f) {
    if (busy) return; el.disabled = true;
    try { await f(); } catch (e) { x.toast(e.message || "That didn't go through. Try again.", true); } finally { el.disabled = false; }
  }
  const yes = (el) => act(el, async () => {
    const p = asking; if (!p) return;
    clearTimeout(timer);
    const ok = await start(p); if (asking === p) asking = null;
    x.toast(ok ? "You're BUSY until you drop off" : "That needs you to be ON, with no other job or call.", !ok);
    draw();
  });
  async function start(p) {
    const m = far(p) ?? 20000, ok = await send({ lat: p.lat, lng: p.lng, secs: longest(m) });
    if (ok) { to = p; x.keep.set("trip", { label: p.label, lat: p.lat, lng: p.lng }); there = held = false; best = m; }
    return ok;
  }
  /** They said yes to a passenger who sent where they're going from the sticker in the cab (105). false: no firm of theirs has trips on, or they aren't ON. */
  const begin = async (p) => { if (busy || !can()) return false; asking = null; clearTimeout(timer); const ok = await start(p).catch(() => false); draw(); return ok; };
  const end = (el) => act(el, async () => { const next = x.next(); await send(null); over(); asking = null; draw(); x.toast(next ? "Dropped off. Now your follow-on job" : "Dropped off. You're ON"); });
  const wait_ = (el) => act(el, async () => { const t = now(); if (t) await send({ lat: t.lat, lng: t.lng, secs: MORE }); held = true; draw(); });
  function over() { x.keep.drop("trip"); to = null; there = held = was = false; best = Infinity; }

  // ---------- on the way ----------
  /** After every look at the server, and every few seconds: is it over, are they there, does its end need moving on? */
  async function look() {
    const t = now(), k = x.keep.get("trip");
    if (!t && k && !was && x.homes().length) x.keep.drop("trip");   // it ended while this was off
    if (t && k && !to && metres(k, t) < 400) to = k;   // carried on after a restart: CabDesk only has roughly where
    if (!t) { if (was) { over(); draw(); if (!x.next() && x.homes().some((h) => h.status === "available") && !x.homes().some((h) => h.busy)) x.toast("Your trip has ended, so you're ON for new jobs"); } return; }
    was = true; if (busy || held) return;
    const m = far(to ?? t); if (m == null || there) return;
    try {
      if (m <= THERE) { if (await send({ lat: t.lat, lng: t.lng, secs: LEFT })) { there = true; draw(); } return; }
      if (best === Infinity) best = m;
      if (Date.now() - told > AGAIN && m < best - 300) { best = m; await send({ lat: t.lat, lng: t.lng, secs: longest(m) }); }   // only while they get nearer
    } catch {}   // no signal: at the next look
  }
  setInterval(look, 5000);

  // ---------- the card ----------
  function card() {
    const t = now(); if (!t) return "";
    const m = far(to ?? t);
    return jobBox({ job: "trip", cls: "linejob", attrs: `id="tripcard"`, status: "Passenger on board", tone: "now", from: `Off the rank${m == null || there ? "" : ` · ${milesToGo(m)} to go`}`,
      facts: to ? [`To ${to.label}`] : [], go: jobGo("Passenger dropped off", "data-tripend"), foot: "You're BUSY until then. Stopping the sat nav doesn't end it." });
  }
  const wire = (root) => root.querySelectorAll("[data-tripend]").forEach((b) => { b.onclick = () => end(b); });
  return { ask, begin, on, card, wire, look };
}
