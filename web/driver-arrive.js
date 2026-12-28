// "Arrived" works at the pickup, not miles before it: tapping it tells the passenger that the cab is outside, and starts the no-show wait.
// Further away the button is off and says how far there is to go; it comes on by itself. A driver must never be stuck, so "I'm here,
// the map is wrong" is always there when it's off, and when the app can't be sure where they are (no position, an old or rough one, or a pickup
// that isn't on the map) the button works, after asking.
const NEAR = 400;        // metres in a straight line: wide enough for a station or an arena, whose map point is often the middle
const FRESH = 120000;    // an older position says nothing about now
const R = 6371000, rad = (d) => d * Math.PI / 180;
const metres = (a, b) => Math.hypot(rad(b.lng - a.lng) * Math.cos(rad((a.lat + b.lat) / 2)), rad(b.lat - a.lat)) * R;

/** How the driver stands to a pickup. fixes: [{ lat, lng, at, acc }], acc in metres if known. → { is: "near" | "far" | "unsure", m }. Unsure with m: a rough position that may well be there */
export function standing(pickup, fixes, now = Date.now()) {
  if (!Number.isFinite(pickup?.lat) || !Number.isFinite(pickup?.lng)) return { is: "unsure" };
  const seen = fixes.filter((f) => f && Number.isFinite(f.lat) && Number.isFinite(f.lng) && now - f.at < FRESH).sort((a, b) => b.at - a.at)
    .map((f) => ({ m: metres(f, pickup), acc: f.acc || 0 }));
  if (!seen.length) return { is: "unsure" };
  if (seen.some((f) => f.m <= NEAR)) return { is: "near" };
  return seen.some((f) => f.m - f.acc <= NEAR) ? { is: "unsure", m: seen[0].m } : { is: "far", m: seen[0].m };
}
export const milesToGo = (m) => { const mi = m / 1609.344; return mi < 0.95 ? `${Math.max(0.3, mi).toFixed(1)} miles` : mi < 9.95 ? `${mi.toFixed(1)} miles` : `${Math.round(mi)} miles`; };

/** x: { fixes() } */
export function makeArrive(x) {
  const of = (el) => standing({ lat: parseFloat(el.dataset.alat), lng: parseFloat(el.dataset.alng) }, x.fixes());
  /** The button. attrs: what makes a tap on it move the job on. Both buttons have them, so the page wires them alike and asks ok() first. */
  const html = (lat, lng, attrs, off = false) => {
    const s = standing({ lat, lng }, x.fixes()), far = s.is === "far";
    return `<div data-arrive data-alat="${lat ?? ""}" data-alng="${lng ?? ""}" ${off ? "data-off" : ""}><button class="btn brick bigbtn" ${attrs} ${off || far ? "disabled" : ""}>${label(s)}</button>
      <button class="btn alt sm" style="margin-top:8px" ${attrs} data-anyway ${off ? "disabled" : ""} ${far ? "" : "hidden"}>I'm here, the map is wrong</button></div>`;
  };
  const label = (s) => s.is === "far" ? `Arrived · ${milesToGo(s.m)} to go` : "Arrived";
  /** The no-show button: only on screen while the cab is at the pickup, by the same distance as Arrived. The server checks it again (_shared/no_show.ts).
   * pin: { lat, lng }; undefined while it's looked up; null for a pickup with no place on the map, where nobody can check, so it shows. Where the phone is wrong, the office can mark it. */
  const may = (pin) => { if (pin === null) return true; if (!pin) return false; const s = standing(pin, x.fixes()); return s.is === "near" || (s.is === "unsure" && s.m != null); };
  const noShow = (pin, attrs) => { const yes = may(pin); return `<div class="nosh" data-noshow data-alat="${pin?.lat ?? ""}" data-alng="${pin?.lng ?? ""}" ${pin === null ? "data-free" : ""}><button class="btn alt bigbtn" ${attrs} ${yes ? "" : "hidden"}>Passenger didn't show</button>
      <p class="jxf" ${yes ? "hidden" : ""}>"Passenger didn't show" appears here when you're at the pickup. If you're there and it doesn't, ask the office to mark it.</p></div>`; };
  const pinIn = (el) => ("free" in el.dataset ? null : el.dataset.alat ? { lat: parseFloat(el.dataset.alat), lng: parseFloat(el.dataset.alng) } : undefined);
  /** Where the phone is, to send with a no-show */
  const here = () => { const f = x.fixes().filter((p) => p && Number.isFinite(p.lat) && Date.now() - p.at < FRESH).sort((a, b) => b.at - a.at)[0]; return f ? { lat: f.lat, lng: f.lng, acc: Math.round(f.acc || 0) } : {}; };
  /** Keeps the buttons on screen up to date as the cab moves, without drawing the page again. */
  function tick() {
    document.querySelectorAll("[data-noshow]").forEach((el) => { const yes = may(pinIn(el)), [b, p] = el.children; if (b.hidden === yes) { b.hidden = !yes; p.hidden = yes; } });
    document.querySelectorAll("[data-arrive]").forEach((el) => {
      const s = of(el), [main, anyway] = el.querySelectorAll("button"), far = s.is === "far";
      if (main.textContent !== label(s)) main.textContent = label(s);
      if (anyway.hidden !== !far) { anyway.hidden = !far; main.disabled = far || "off" in el.dataset; }
    });
  }
  /** Before a tap moves the job on: true at the pickup, otherwise asks. Any other button: true. */
  function ok(button) {
    const el = button.closest("[data-arrive]"); if (!el) return true;
    const s = of(el); if (s.is === "near") return true;
    return confirm(s.is === "far" ? `The map says you're ${milesToGo(s.m)} from the pickup. Are you really there? The passenger may be told you're outside.`
      : "TaxiDesk can't check that you're at the pickup. Are you there? The passenger may be told you're outside.");
  }
  setInterval(tick, 2000);
  return { html, ok, noShow, here };
}
