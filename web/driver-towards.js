// Only the passenger calls going the driver's way (086): the tick in the "Heading to" box, and a banner on every tab while it's on, so
// nobody misses calls without knowing why. The choice is kept on the server, because General Dispatcher does the choosing: it knows
// where each job goes. It can be made on General Dispatcher's own page too, and shows here just the same. The latest choice wins.

/** x: { api, esc, hhmm, toast, homes(), done(home) } */
export function makeTowards(x) {
  let was = null;   // the limits at the last look, to say when one has run out
  const firms = () => x.homes().filter((h) => h.lines?.agreed && h.lines.area);
  /** The limits in force, one for each place, with the firms whose calls it's for (nearly always just one). */
  function limits() {
    const by = new Map();
    for (const h of x.homes()) {
      const t = h.lines?.agreed ? h.lines.towards : null; if (!t || new Date(t.until) <= Date.now()) continue;
      const key = [t.place, t.miles, t.until, t.here].join("|"); if (!by.has(key)) by.set(key, { ...t, firms: [] });
      by.get(key).firms.push(h.company);
    }
    return [...by.values()];
  }
  const same = (t, g) => !!g && t.here && Number(t.lat) === g.lat && Number(t.lng) === g.lng && Number(t.miles) === g.miles;
  /** Are calls limited to where they say they're heading? */
  const on = (g) => limits().some((t) => same(t, g));
  const near = (m) => { const n = Math.round(m * 10) / 10; return `${n} mile${n === 1 ? "" : "s"}`; };

  const banner = () => limits().map((t) => `<div class="banner"><b>You only get passenger calls for jobs towards ${x.esc(t.place)}</b>, from ${x.esc(t.firms.join(", "))}${t.here ? "" : ", as you chose on their own page"}:
    ending within ${near(t.miles)} of there, or on the way. Until ${x.hhmm(t.until)}, or when you go on DND. Passengers who pick your cab themselves can still ring.<br><button class="btn brick" data-anywhere>Take calls to anywhere</button></div>`).join("");

  /** In the "Heading to" box, for a driver who takes these calls from a system that acts on it. Off until they tick it. */
  function tick(g) {
    const hs = firms(); if (!hs.length) return "";
    const off = hs.every((h) => h.status === "off today");
    return `<label class="gtonly"><input type="checkbox" id="gtonly"${on(g) ? " checked" : ""}${off ? " disabled" : ""}><span><b>Only ring me for passenger calls going that way</b><br>
      <span class="r">${off ? "Tap ON first. " : ""}For 4 hours, or until you go on DND. Calls for other jobs, or with no drop-off yet, won't ring. Job offers still come as usual, and passengers who pick your cab themselves can still ring. ${x.esc(hs.map((h) => h.company).join(", "))} can see the place.</span></span></label>`;
  }

  /** Sends the choice. True when it was kept. */
  async function choose(towards, el, said) {
    if (el) el.disabled = true;
    try { const d = await x.api("line_towards", { towards }); was = null; x.done(d); was = limits(); x.toast(said); return true; }
    catch (e) { x.toast(e.message, true); if (el) { el.disabled = false; if (el.type === "checkbox") el.checked = !el.checked; } return false; }
  }
  const anywhere = (el) => choose(null, el, "You can be rung for jobs to anywhere again");

  function wire(root, g) {
    root.querySelectorAll("[data-anywhere]").forEach((b) => { b.onclick = () => anywhere(b); });
    const c = root.querySelector("#gtonly");
    if (c) c.onchange = () => (c.checked ? choose({ place: g.q, lat: g.lat, lng: g.lng, miles: g.miles }, c, `You'll only be rung for jobs towards ${g.q}`) : anywhere(c));
  }

  /** After each look at the server: say so when it ran out by itself. */
  function home() {
    const now = limits();
    if (was?.length && !now.length && was.some((t) => new Date(t.until) <= Date.now()) && firms().some((h) => h.status !== "off today")) x.toast("Your 4 hours are up: you can be rung for jobs to anywhere again");
    was = now;
  }
  return { banner, tick, wire, home, on, anywhere };
}
