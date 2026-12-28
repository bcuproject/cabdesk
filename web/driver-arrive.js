// "Arrived" works at the pickup, not miles before it: tapping it tells the passenger that the cab is outside, and starts the no-show wait.
// Further away the button is grey, and it comes on by itself. A driver must never be stuck, so a tap on the grey one asks
// "Are you at the pickup?", and so does one when the app can't be sure where they are (no position, an old or rough one, or a pickup that isn't on the map).
// A Yes moves the job on, and nothing else: the no-show button still goes by where the cab is.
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
  /** The button. attrs: what makes a tap on it move the job on. The page asks ok() first. */
  const html = (lat, lng, attrs, off = false) => {
    const s = standing({ lat, lng }, x.fixes());
    return `<div data-arrive data-alat="${lat ?? ""}" data-alng="${lng ?? ""}"><button class="btn brick bigbtn${s.is === "far" ? " far" : ""}" ${attrs} ${off ? "disabled" : ""}>Arrived</button></div>`;
  };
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
      const s = of(el), b = el.querySelector("button");
      b.classList.toggle("far", s.is === "far");
    });
  }
  /** Before a tap moves the job on: true at the pickup, otherwise asks (a promise of true or false). Any other button: true. */
  function ok(button) {
    const el = button.closest("[data-arrive]"); if (!el) return true;
    const s = of(el); if (s.is === "near") return true;
    return new Promise((done) => {
      const d = document.createElement("dialog"); d.className = "askat";
      d.innerHTML = `<h2>Are you at the pickup?</h2><p>${s.is === "far" ? `The map says it's ${milesToGo(s.m)} away. ` : ""}The passenger may be told you're outside.</p><div class="big2"><button class="btn alt bigbtn" value="no">Not yet</button><button class="btn brick bigbtn" value="yes">Yes</button></div>`;
      d.querySelectorAll("button").forEach((b) => { b.onclick = () => d.close(b.value); });
      d.addEventListener("close", () => { d.remove(); done(d.returnValue === "yes"); }); document.body.append(d); d.showModal();
    });
  }
  setInterval(tick, 2000);
  return { html, ok, noShow, here };
}
