// The driver's finished bookings, newest first, day by day: the office's (driver function, "history"), General Dispatcher's (its driver-line, over the secret
// line of the inbox: driver-inbox.js) and their own from the Diary. About a month at a time. Kept in this page's memory only.
// No passenger's name or number is in it, and a VIP job says nothing about where. Hidden while a passenger is on board, as they may see the screen.
import { doneBox } from "./driver-jobs.js";

const MONTH = 31 * 864e5, FRESH = 60000;

/** x: { esc, money, dayName, hhmm, api, there(from, to) → { jobs, bad } from General Dispatcher, who() → whose it is, hide() → a passenger can see the screen, changed() } */
export function makePast(x) {
  let mine = null, got = new Map(), since = null, at = 0, busy = false, bad = false, part = false, own = false;   // since: how far back it goes. part: General Dispatcher didn't answer. own: their own bookings couldn't be had
  const reset = () => { got = new Map(); since = null; at = 0; busy = false; bad = part = own = false; };

  async function load(older) {
    if (busy) return; const whose = mine, to = older ? since : Date.now(), from = older || since == null ? to - MONTH : Math.max(since, to - MONTH);
    busy = true; bad = false; const span = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
    try {
      const [r, gd] = await Promise.all([x.api("history", span), x.there(span.from, span.to)]);
      if (whose !== mine) return;
      for (const j of [...r.jobs, ...gd.jobs]) got.set(`${j.kind}${j.id}`, j);
      since = since == null ? from : Math.min(since, from); part = gd.bad; own = r.own_missing === true; if (!older) at = Date.now();
    } catch { if (whose === mine) { bad = true; at = Date.now(); } }
    finally { if (whose === mine) { busy = false; x.changed(); } }
  }

  const status = (j) => j.outcome === "no_show" ? "No-show" : j.outcome === "cancel_fee" ? "Cancelled, with a fee" : "Done";
  function box(j) {
    const from = j.kind === "own" ? "Your own booking" : [j.firm, j.ref].filter(Boolean).join(" · "), where = j.vip ? "" : j.pickup || (j.kind === "own" ? "No address kept" : "");
    return doneBox({ job: `past-${j.id}`, when: x.hhmm(j.at), price: j.pence != null ? x.money(j.pence) || "£0" : j.meter ? "Meter fare" : "", pickup: where, dropoff: j.vip ? "" : j.dropoff, status: [status(j), from].filter(Boolean).join(" · ") });
  }
  function html() {
    if (mine !== x.who()) { mine = x.who(); reset(); }
    if (x.hide()) return `<div class="card"><p class="note" style="margin:0">Passenger on board, so your history is hidden.</p></div>`;
    if (!busy && Date.now() - at > FRESH) load(false);
    if (since == null) return bad ? `<p class="empty">Can't load your history just now.</p><button class="btn alt bigbtn" data-pastagain>Try again</button>` : `<p class="empty">Loading…</p>`;
    const all = [...got.values()].sort((a, b) => new Date(b.at) - new Date(a.at)), days = new Map();
    for (const j of all) { const d = new Date(j.at).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }); days.set(d, [...(days.get(d) ?? []), j]); }
    const back = new Date(since).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    return (bad ? `<p class="note">Can't check for more just now.</p>` : "") + (part ? `<p class="note">Can't reach the dispatcher just now, so its jobs may be missing.</p>` : "") + (own ? `<p class="note">Your own bookings can't be shown just now.</p>` : "")
      + ([...days].map(([d, js]) => `<div class="ibd">${x.esc(d)} <small style="font-weight:600;color:var(--mute)">${js.length} job${js.length === 1 ? "" : "s"}</small></div>${js.map(box).join("")}`).join("") || `<p class="empty">No finished bookings yet.</p>`)
      + `<p class="note">Back to ${x.esc(back)}.</p><button class="btn alt bigbtn" data-pastmore${busy ? " disabled" : ""}>${busy ? "Loading…" : "Show earlier"}</button>`;
  }
  function wire(root) {
    root.querySelectorAll("[data-pastmore]").forEach((b) => (b.onclick = () => { load(true); x.changed(); }));
    root.querySelectorAll("[data-pastagain]").forEach((b) => (b.onclick = () => { load(false); x.changed(); }));
  }
  return { html, wire };
}
