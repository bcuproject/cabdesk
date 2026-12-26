// 999 from the SOS (driver-app.html). SOS tells the office and the firm's drivers; it never rings 999. This is the screen that comes up with
// it, with where the driver is in words to read out, and a Call 999 button. The button only opens the phone's own dialler with 999 typed in:
// the driver presses call there. The app can't see whether a call was made, so nothing here ever says that it was.
// Drivers mostly have an Android tablet, and many of those can't make calls even with a SIM in. So on a tablet the screen starts with ringing 999
// on the driver's own phone, and the place to read out is big; calling from the tablet is the main button only when the Android app says it can.

const KEYPAD_MS = 4000, MOVED_M = 50;
const rad = (d) => d * Math.PI / 180;
const apart = (a, b) => { const x = rad(b.lng - a.lng) * Math.cos(rad((a.lat + b.lat) / 2)), y = rad(b.lat - a.lat); return Math.sqrt(x * x + y * y) * 6371000; };

/** Can this device ring 999? can: "no" (sure), "maybe" (a browser can't tell) or "yes" (a phone; even then it needs signal).
 *  phone: what the Android app says ({calls, sim}), or null in a browser and in older apps. */
export function canRing({ phone = null, pc = false, ua = navigator.userAgent, touch = navigator.maxTouchPoints, small = Math.min(screen.width, screen.height) } = {}) {
  if (phone?.calls === false) return { can: "no", why: "This device can't make phone calls, even with a SIM in." };
  if (phone?.sim === "none") return { can: "no", why: "There's no SIM card in this device, so it can't ring 999." };
  if (phone?.calls && phone.sim === "ready") return { can: "yes" };
  if (pc) return { can: "no", why: "This computer can't ring 999." };
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return { can: "no", why: "An iPad can't ring 999 by itself." };
  if (/iPhone/.test(ua) || (/Android/.test(ua) && /Mobile/.test(ua) && small < 600)) return { can: "yes" };   // some tablets call themselves Mobile
  return { can: "maybe" };
}

/** The street from Photon's nearest place ("" when there isn't one). */
export function streetFrom(j) {
  const p = j?.features?.[0]?.properties;
  if (!p || (p.countrycode && p.countrycode.toUpperCase() !== "GB")) return "";
  return p.street || (p.osm_key === "highway" ? p.name : "") || "";
}
/** Where they are, in words: the nearest street and postcode. Either can be missing; with no signal both are. */
export async function placeWords({ lat, lng }, get = fetch) {
  const ask = async (url) => { try { const r = await get(url, { signal: AbortSignal.timeout(8000) }); return r.ok ? await r.json() : null; } catch { return null; } };
  const at = `lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}`;
  const [s, p] = await Promise.all([ask(`https://photon.komoot.io/reverse?${at}&lang=en`), ask(`https://api.postcodes.io/postcodes?${at}&limit=1`)]);
  const pc = p?.result?.[0];
  return { street: streetFrom(s), postcode: pc?.postcode ?? "", area: pc?.admin_district ?? "" };
}
const metresText = (m) => (m >= 1609 ? `${Math.round(m / 1609)} mile${Math.round(m / 1609) === 1 ? "" : "s"}` : `${Math.max(5, Math.round(m / 5) * 5)} metres`);
/** How good the position is: how old, and how close. bad: say it as a warning. */
export function howGood({ at, acc }, now = Date.now()) {
  const s = Math.max(0, Math.round((now - at) / 1000)), old = s >= 120, rough = acc > 200;
  const when = s < 10 ? "just now" : s < 120 ? `${Math.floor(s / 10) * 10} seconds ago` : s < 7200 ? `${Math.floor(s / 60)} minutes ago` : `${Math.floor(s / 3600)} hours ago`;
  return { bad: old || rough, text: `${old ? "This is where you were " : "Taken "}${when}${acc ? `${rough ? ". Only a rough position:" : ","} within about ${metresText(acc)}` : ""}.` };
}

/** box: the empty element for it. where(): the newest position {lat, lng, at, acc} or none. look(): ask the device for a new one.
 *  alert(): how the SOS itself is doing, {state: "sending" | "sent" | "failed" | "off", at, error}. again(): send the SOS again. ok(): "I'm OK".
 *  cab(): the registration. native: the Android app's Phone plugin, or null. */
export function make999({ box, esc, hhmm, where, look, alert, again, ok, cab, native, pc }) {
  let open = false, since = 0, phone = null, tried = null, turn = null, words = null, looked = 0, timer = null;
  const askPhone = async () => { try { phone = (await native?.status()) ?? null; } catch { phone = null; } draw(); };   // a SIM can be put in at any time

  function told() {
    const a = alert();
    if (a.state === "sent") return `<div class="n9st ok"><b>✅ SOS sent at ${esc(hhmm(a.at))}</b> to your office and the firm's drivers. They are not the police.</div>`;
    if (a.state === "sending") return `<div class="n9st"><b>Sending your SOS to the office…</b> It hasn't gone through yet.</div>`;
    if (a.state === "failed") return `<div class="n9st bad"><b>⚠️ Your SOS has NOT been sent. The office hasn't been told.</b> ${esc(a.error)} <button class="n9b" data-n9="again">Send it again</button></div>`;
    return `<div class="n9st"><b>Your SOS is off.</b> The office isn't being told where you are.</div>`;
  }
  function call() {
    const c = canRing({ phone, pc }), a = (cls, text) => `<a class="${cls}" href="tel:999" data-n9="call">${text}</a>`;
    if (c.can === "yes") return `${a("n9call", "Call 999")}<p class="n9how">999 isn't rung until you press call on the next screen.</p>${tried ? after() : ""}`;
    const no = c.can === "no";
    return `<div class="n9no"><b>Ring 999 on your own phone</b>${no ? `${esc(c.why)} No phone? Ask someone near you to ring.` : "This tablet may not be able to make calls. No phone? Ask someone near you to ring, or try from here."}</div>${tried ? after() : ""}${a(no ? "n9try" : "n9call n9maybe", no ? "Try from here anyway" : "Try 999 from this tablet")}${no ? "" : `<p class="n9how">999 isn't rung until you press call on the next screen.</p>`}`;
  }
  // After the tap. "away": something opened over the app, most likely the keypad. That's all the app can know, so it never says more.
  const after = () => tried === "none" ? `<div class="n9no" role="alert"><b>999 has NOT been called</b>This device has no phone keypad to open. Use your own phone, or ask someone near you to ring 999.</div>`
    : tried === "no" ? `<div class="n9no" role="alert"><b>Nothing seems to have opened</b>Unless you can hear 999 answering, nobody has been called. Use your own phone, or ask someone near you to ring 999.</div>`
    : tried === "away" ? `<div class="n9st"><b>Did you speak to 999?</b> The app can't tell. If you didn't, nobody has been called: try again or use your own phone.</div>`
    : `<div class="n9st"><b>Opening the keypad…</b> Press call there to ring 999.</div>`;
  function place() {
    const f = where();
    if (!f) return `<div class="n9st bad"><b>This device hasn't got your location.</b> Look for a street sign, a door number or a landmark to read out.</div>`;
    const g = howGood(f), near = words && !(f.acc > 200) && apart(words.at, f) < MOVED_M ? words : null;
    const line = near ? [near.street, near.postcode, near.area].filter(Boolean).join(", ") : "";
    return `${line ? `<div class="n9near">Near <b>${esc(line)}</b></div>` : ""}
      <div class="n9ll"><span>Latitude</span><b>${f.lat.toFixed(5)}</b><span>Longitude</span><b>${f.lng < 0 ? "minus " : ""}${Math.abs(f.lng).toFixed(5)}</b></div>
      <p class="n9age${g.bad ? " bad" : ""}">${esc(g.text)}${line ? " The street is the nearest one on the map, so check the signs." : ""}</p>`;
  }
  // Each part is changed only when its own words change: the position's age moves all the time, and must never swap the Call button from under a finger.
  const parts = {};
  function part(name, now) {
    if (parts[name] === now) return; parts[name] = now;
    const el = box.querySelector(`[data-part="${name}"]`), had = el.contains(document.activeElement) ? document.activeElement.dataset.n9 : null;
    el.innerHTML = now; if (had) el.querySelector(`[data-n9="${had}"]`)?.focus();
  }
  function draw() {
    if (!open) return;
    const reg = cab();
    part("told", told()); part("call", call());
    part("say", `${place()}${reg ? `<div class="n9near">Black cab, registration <b>${esc(reg)}</b></div>` : ""}`);
    part("ok", alert().state === "sent" ? `<button class="n9b n9ok" data-n9="ok">I'm OK, end the SOS</button>` : "");
  }
  async function tick() {
    if (!open || document.hidden) return;
    if (Date.now() - looked > 10000) { looked = Date.now(); Promise.resolve(look()).then(draw, () => {}); }
    const f = where();
    if (f && !(f.acc > 200) && !(words && apart(words.at, f) < MOVED_M && (words.street || words.asked > Date.now() - 15000))) {
      const mine = words = { at: { lat: f.lat, lng: f.lng }, asked: Date.now(), ...(words && apart(words.at, f) < MOVED_M ? { street: words.street, postcode: words.postcode, area: words.area } : {}) };
      placeWords(f).then((w) => { if (words !== mine) return; for (const k of ["street", "postcode", "area"]) if (w[k]) mine[k] = w[k]; draw(); });
    }
    draw();
  }
  function ring(e) {
    if (Date.now() - since < 800) return e.preventDefault();   // the finger that was holding SOS
    const mine = turn = {}, set = (x) => { if (turn === mine) { tried = x; draw(); } };
    tried = "wait"; setTimeout(draw);   // after the tap has done its work: the link must still be on the page for that
    const left = () => { if (document.hidden) set("away"); };   // a slow device may take longer than KEYPAD_MS, so go on listening
    document.addEventListener("visibilitychange", left);
    setTimeout(() => { if (tried === "wait") set("no"); }, KEYPAD_MS); setTimeout(() => document.removeEventListener("visibilitychange", left), 60000);
    if (!phone) return;   // no word from the Android app: the link itself opens the keypad
    e.preventDefault();
    native.keypad().then((r) => { if (r?.opened === false) set("none"); }, () => set("none"));
  }
  box.addEventListener("click", (e) => {
    const b = e.target.closest("[data-n9]"); if (!b) return;
    const what = b.dataset.n9;
    if (what === "call") return ring(e);
    if (what === "close") return api.close();
    if (what === "again") return again();
    if (what === "ok") return ok();
  });
  document.addEventListener("keydown", (e) => { if (open && e.key === "Escape") api.close(); });
  const api = {
    show() {
      if (open) return draw();
      open = true; since = Date.now(); tried = null; looked = 0; for (const k in parts) delete parts[k];
      box.innerHTML = `<div class="n9in"><div class="n9top"><h2>Need the police or an ambulance?</h2><button class="n9b" data-n9="close">Close</button></div>
        <div data-part="told" role="status"></div><div class="n9two"><section><div data-part="call"></div><p class="n9how">Can't speak? Stay on the line, listen, and press 55 when you're asked to.</p></section>
        <section class="n9say"><h3>Read this out</h3><div data-part="say"></div></section></div><div data-part="ok"></div></div>`;
      box.hidden = false; box.scrollTop = 0; box.focus();
      askPhone(); draw(); tick(); timer = setInterval(tick, 1000);
    },
    close() { open = false; clearInterval(timer); box.hidden = true; box.innerHTML = ""; },
    draw, get open() { return open; },
  };
  return api;
}
