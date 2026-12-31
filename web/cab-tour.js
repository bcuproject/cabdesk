// The map and tourist guide on the passenger's own phone, on the page behind the sticker in the cab (cab.html).
// It uses this phone's own place, so nothing is asked of the driver or the server. That place stays here, but for what's needed to find the sights: Wikipedia is
// asked what is near a spot within about 100 metres of it, and the map's pictures come from OpenFreeMap. No adverts.
// While a ride from the sticker is on (112) it's also the way there: the cab, the destination, how far is left and when they'll arrive. The phone is in the cab, so
// its place is the cab's. Without it, the driver's app says where the cab is. The server works out the way, and keeps neither.
import { metres, placesNear } from "./tour-places.js";
import { pointDistance, routeProgress } from "./driver-nav.js";

const FLAG = `<svg viewBox="0 0 64 56" width="64" height="56" aria-hidden="true">
  <ellipse cx="32" cy="52" rx="7" ry="3" fill="#c8371e" stroke="#fff" stroke-width="1.5"/>
  <path d="M33.5 5L38.5 6.9L43.5 6.9L48.5 5L53.5 3.1L58.5 3.1L63.5 5L63.5 25L58.5 23.1L53.5 23.1L48.5 25L43.5 26.9L38.5 26.9L33.5 25zM30.5 3.5a1.5 1.5 0 0 1 3 0V52h-3z" fill="#fff" stroke="#fff" stroke-width="3.5" stroke-linejoin="round"/>
  <path d="M33.5 5L38.5 6.9L43.5 6.9L48.5 5L53.5 3.1L58.5 3.1L63.5 5L63.5 25L58.5 23.1L53.5 23.1L48.5 25L43.5 26.9L38.5 26.9L33.5 25z" fill="#fff" stroke="#141210" stroke-width="1.2" stroke-linejoin="round"/>
  <path d="M33.5 5L38.5 6.9L38.5 11.9L33.5 10zM43.5 6.9L48.5 5L48.5 10L43.5 11.9zM53.5 3.1L58.5 3.1L58.5 8.1L53.5 8.1zM38.5 11.9L43.5 11.9L43.5 16.9L38.5 16.9zM48.5 10L53.5 8.1L53.5 13.1L48.5 15zM58.5 8.1L63.5 10L63.5 15L58.5 13.1zM33.5 15L38.5 16.9L38.5 21.9L33.5 20zM43.5 16.9L48.5 15L48.5 20L43.5 21.9zM53.5 13.1L58.5 13.1L58.5 18.1L53.5 18.1zM38.5 21.9L43.5 21.9L43.5 26.9L38.5 26.9zM48.5 20L53.5 18.1L53.5 23.1L48.5 25zM58.5 18.1L63.5 20L63.5 25L58.5 23.1zM30.5 3.5a1.5 1.5 0 0 1 3 0V52h-3z" fill="#141210"/></svg>`;
const CAB = `<svg viewBox="0 0 32 60" width="30" height="56" aria-hidden="true">
  <path d="M1.5 18h4v5h-4zM26.500 18h4v5h-4z" fill="#141210" stroke="#fff"/>
  <path d="M16 2c6.500 0 10.500 2 11 7l.5 14v25c0 6-3 9-11.500 9S4.500 54 4.500 48V23L5 9c.5-5 4.500-7 11-7z" fill="#141210" stroke="#fff" stroke-width="2"/>
  <path d="M7 19c5-3 13-3 18 0l-1.800 6.500c-4-1.500-10.400-1.500-14.400 0z" fill="#a9d3ea"/>
  <path d="M8.500 48.500c4.500 1.500 10.500 1.500 15 0l1 4c-5 2-12 2-17 0z" fill="#a9d3ea"/>
  <path d="M6.300 26l1.700 1.500v18l-1.700 1.500zM25.700 26l-1.700 1.500v18l1.700 1.500z" fill="#6f94a8"/>
  <rect x="9.500" y="28" width="13" height="6" rx="2" fill="#ffb81c"/>
  <circle cx="9" cy="6.800" r="1.700" fill="#fff3c4"/><circle cx="23" cy="6.800" r="1.700" fill="#fff3c4"/></svg>`;

const ML = "https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/", STYLE = "https://tiles.openfreemap.org/styles/liberty";
const VOICE = { en: "en-GB", fr: "fr-FR", es: "es-ES", de: "de-DE", it: "it-IT", pt: "pt-PT", nl: "nl-NL", pl: "pl-PL", ru: "ru-RU", tr: "tr-TR", ar: "ar-SA", hi: "hi-IN", zh: "zh-CN", ja: "ja-JP", ko: "ko-KR" };
const FAR = 450, OLD = 180000, STAY = 25000;   // looks again after this many metres, or this long. A sight stays up at least this long
let lib = null;
const load = () => lib ??= new Promise((ok, no) => {
  const css = document.createElement("link"); css.rel = "stylesheet"; css.href = `${ML}maplibre-gl.min.css`;
  const js = document.createElement("script"); js.src = `${ML}maplibre-gl.min.js`; js.onload = () => ok(globalThis.maplibregl); js.onerror = () => { lib = null; no(new Error("no map")); };
  document.head.append(css, js);
});

const AGAIN = 120000, OFFROAD = 80;   // the way is worked out again after this long, for the traffic, or when the cab is this many metres off it
/** x: { box, T: the words (cab-words.js), esc, dest() → {lat, lng, name} or null, shut() → it was closed, riding() → a ride is on,
 *  way({at, to, route}) → {cab: {lat, lng}, route: {secs, line}}: cab only when at is null, route only when asked for } */
export function makeTour(x) {
  let on = false, map = null, ml = null, me = null, flag = null, pins = [], at = null, watch = null, places = [], from = null, since = 0, busy = false, now = null, up = 0, talking = false, hushed = false;
  let sights = false, flat = false, cab = null, blind = false, way = null, wayAt = 0, asking = false, tick = null, glide = 0, turned = 0, framed = 0, lined = false;
  let aloud = false; const seen = new Set(), T = x.T, $ = (q) => x.box.querySelector(q);

  /** sights: false for the ride alone, until they ask for the guide too */
  async function open({ guide = true } = {}) {
    if (on) { if (guide && !sights) { sights = true; if (!at && blind) note(T.allow); moved(); } return; }
    sights = guide; on = true; x.box.hidden = false; x.box.dir = T.rtl ? "rtl" : "ltr"; x.box.lang = T.lang;
    x.box.innerHTML = `<div class="tway" role="status" hidden></div><div class="tmap"></div><button type="button" class="tback" hidden>◎</button><button type="button" class="tshut" aria-label="Close">✕</button><p class="tnote" role="status" hidden></p><div class="tsight" aria-live="polite"></div>`;
    $(".tshut").onclick = () => shut(); $(".tback").setAttribute("aria-label", T.map); $(".tback").onclick = () => { follow = true; framed = 0; $(".tback").hidden = true; moved(); };
    x.box.scrollIntoView({ behavior: "smooth", block: "center" });
    if (navigator.geolocation) watch = navigator.geolocation.watchPosition((p) => { at = { latitude: p.coords.latitude, longitude: p.coords.longitude }; note(""); moved(); }, () => { blind = true; if (!at && sights) note(T.allow); road(); }, { enableHighAccuracy: true, maximumAge: 5000 });
    else { blind = true; if (sights) note(T.allow); }
    clearInterval(tick); tick = setInterval(road, 10000); road();
    const start = { container: $(".tmap"), style: STYLE, center: at ? [at.longitude, at.latitude] : [-0.1276, 51.5072], zoom: at ? 15 : 11, attributionControl: { compact: true } }, mine = $(".tmap");
    try {
      try { ml = await load(); if (!on || mine !== $(".tmap")) return; map = new ml.Map(start); flat = false; }
      catch {   // a phone that can't draw the usual map gets a plain one with the same streets
        const plain = await import("./flat-map.js"); if (!on || mine !== $(".tmap")) return;
        mine.replaceChildren(); mine.classList.remove("maplibregl-map"); ml = plain; map = new ml.Map(start); map.addControl(new ml.AttributionControl()); flat = true;
      }
      const theirs = (e) => { if (e?.originalEvent) { follow = false; $(".tback").hidden = false; } };
      map.on("dragstart", theirs); map.on("zoomstart", theirs); if (!flat) map.on("load", () => { lined = true; line(); }); else { lined = true; line(); }
      setTimeout(() => mine.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"), 5000);   // who made the map: in full at first, then behind its i
      place(); moved(); draw();
    } catch { if (on && mine === $(".tmap")) mine.hidden = true; }   // no map: the sights still show
  }
  let follow = true;
  const note = (t) => { const n = $(".tnote"); if (n) { n.hidden = !t; n.textContent = t; } };
  function shut() {
    on = sights = lined = blind = false; clearInterval(tick); cancelAnimationFrame(glide); cab = way = null; wayAt = 0; framed = 0; stop(); if (watch !== null) navigator.geolocation.clearWatch(watch); watch = null; map?.remove(); map = me = flag = null; at = null; pins = []; now = null; from = null; follow = true;
    x.box.hidden = true; x.box.replaceChildren(); x.shut();
  }

  function moved() {
    const ll = here(); if (!on || !ll) return;
    if (map) {
      const ride = x.riding();
      if (me && me.ride !== ride) { me.remove(); me = null; }
      if (!me) { const e = document.createElement("div"); e.className = ride ? "tcab" : "tme"; if (ride) e.innerHTML = `<i>${CAB}</i>`; me = new ml.Marker({ element: e }).setLngLat(ll).addTo(map); me.ride = ride; me.to = ll; if (!frame()) go(ll, 15); }
      else { slide(ll); if (follow && !frame()) go(ll); }
    }
    eta(); if (x.dest() && offRoad(ll) && Date.now() - wayAt > 20000) road();
    if (!sights || !at) return;
    if (!busy && (!from || metres(from, ll) > FAR || Date.now() - since > OLD)) find(ll);
    look(ll);
  }
  // ---------- the ride ----------
  const here = () => (at ? [at.longitude, at.latitude] : cab ? [cab.lng, cab.lat] : null);
  const go = ([lng, lat], zoom = map.getZoom()) => (flat || document.hidden ? map.jumpTo({ center: { lng, lat }, zoom }) : map.easeTo({ center: { lng, lat }, zoom, duration: 900 }));
  function slide(ll) {   // glides to the new place, and faces the way it went. A few metres is only the phone's place wandering
    const a = me.to; if (a[0] === ll[0] && a[1] === ll[1]) return; const far = pointDistance(a, ll), took = at ? 900 : 9000; cancelAnimationFrame(glide);
    if (me.ride && far > 8) {
      const way = Math.atan2((ll[0] - a[0]) * Math.cos(ll[1] * Math.PI / 180), ll[1] - a[1]) * 180 / Math.PI;
      turned += ((way - turned) % 360 + 540) % 360 - 180; const i = me.getElement().firstChild; if (i?.style) i.style.transform = `rotate(${turned}deg)`;
    }
    me.to = ll; const m = me, from = m.getLngLat(), b = [from.lng, from.lat], t0 = performance.now();
    if (far > 2000 || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return void m.setLngLat(ll);
    const step = (now) => { if (m !== me) return; const t = Math.min(1, Math.max(0, now - t0) / took); m.setLngLat([b[0] + (ll[0] - b[0]) * t, b[1] + (ll[1] - b[1]) * t]); if (t < 1) glide = requestAnimationFrame(step); };
    glide = requestAnimationFrame(step);
  }
  /** The cab and where it's going, both in view. False: there's nowhere to go, so the map stays with the cab */
  function frame() {
    const d = x.dest(), ll = here(); if (!d || !ll || !x.riding() || sights && framed) return false;   // with the guide on, all of it once, and then what they pass
    if (!follow || Date.now() - framed < 8000) return true; framed = Date.now();
    const all = [ll, [d.lng, d.lat], ...(way?.line ?? [])], b = all.reduce((n, p) => n.extend(p), new ml.LngLatBounds(ll, ll));
    const v = map.cameraForBounds(b, { padding: { top: 60, bottom: 40, left: 45, right: 45 }, maxZoom: 16 }); if (v) map.jumpTo({ center: v.center, zoom: v.zoom }); return true;
  }
  const offRoad = (ll) => !way || routeProgress(way.line, ll[1], ll[0]).offRoute > OFFROAD;
  /** Asks the server: where the cab is, if this phone doesn't know, and the way there, when it's time */
  async function road() {
    if (!on || asking || document.hidden || !x.riding()) return; const d = x.dest(), ll = here(), old = Date.now() - wayAt, need = !!d && old > 20000 && (!way || old > AGAIN || ll && offRoad(ll));
    if (at ? !need : !blind) return;   // still waiting for this phone's place
    asking = true; if (need) wayAt = Date.now();
    try {
      const r = await x.way({ at: at && { lat: at.latitude, lng: at.longitude }, to: d && { lat: d.lat, lng: d.lng }, route: need }); if (!on || !x.riding()) return;
      if (r.cab && !at) cab = r.cab;
      const now = x.dest(); if (r.route?.line?.length > 1 && now && now.lat === d.lat && now.lng === d.lng) { let long = 0; r.route.line.forEach((p, i, a) => { if (i) long += pointDistance(a[i - 1], p); }); way = { ...r.route, long }; framed = 0; line(); }
      moved();
    } catch {} finally { asking = false; }   // no signal: the last one goes on counting down
  }
  function line() {
    if (!map || !lined) return; const data = { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: way?.line ?? [] } };
    if (flat) { map.way = way?.line ?? null; map.soon(); return; }
    const s = map.getSource("way"); if (s) return void s.setData(data);
    map.addSource("way", { type: "geojson", data });
    for (const [id, colour, width] of [["way-edge", "#fff", 9], ["way", "#2563eb", 5.5]]) map.addLayer({ id, type: "line", source: "way", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": colour, "line-width": width } });
  }
  function eta() {
    const el = $(".tway"), d = x.riding() && x.dest(), ll = here(); if (!el) return; el.hidden = !d || !ll || !way; if (el.hidden) return;
    const left = Math.max(0, way.long - routeProgress(way.line, ll[1], ll[0]).traveled), secs = way.long ? way.secs * left / way.long : 0, unit = (n, u, o) => new Intl.NumberFormat(T.lang, { style: "unit", unit: u, ...o }).format(n);
    const min = Math.max(1, Math.round(secs / 60)), miles = left / 1609.344, when = new Date(Date.now() + secs * 1000).toLocaleTimeString(T.lang === "en" ? "en-GB" : T.lang, { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const html = `<b>${x.esc(left < 150 ? T.end.near : T.end.arrive.replace("{time}", when))}</b>${left < 150 ? "" : `<span>${x.esc(unit(min, "minute", { unitDisplay: "short" }))} · ${x.esc(unit(miles, "mile", { unitDisplay: "long", maximumFractionDigits: miles < 10 ? 1 : 0, minimumFractionDigits: miles < 10 ? 1 : 0 }))}</span>`}<small dir="auto">🏁 ${x.esc(d.name)}</small>`;
    if (el.innerHTML !== html) el.innerHTML = html;
  }
  /** The ride has started, or its destination has changed */
  function ride() { way = null; wayAt = 0; framed = 0; line(); if (!on) return void open({ guide: false }); place(); moved(); road(); }
  /** It's over: the cab's place isn't shown any more. The guide stays, if they had it on */
  function rideOver() { if (!on) return; way = cab = null; line(); if (!sights) return shut(); if (!at && me) { me.remove(); me = null; } place(); moved(); eta(); }

  async function find(ll) {
    busy = true;
    try { places = await placesNear({ latitude: Number(at.latitude.toFixed(3)), longitude: Number(at.longitude.toFixed(3)) }, T.lang, true); from = ll; since = Date.now(); if (on && at) { draw(); look([at.longitude, at.latitude]); } }
    catch { from = ll; since = Date.now() - OLD + 20000; } finally { busy = false; }   // no signal: again in 20 seconds
  }
  function draw() {   // the famous ones, and the nearest others, on the map
    if (!map) return; pins.forEach((p) => p.remove());
    pins = [...places].sort((a, b) => (b.star ? 1 : 0) - (a.star ? 1 : 0)).slice(0, 20).map((p) => {
      const e = document.createElement("button"); e.type = "button"; e.className = `tpin${p.star ? " star" : ""}`; e.textContent = p.star ? "★" : "•"; e.setAttribute("aria-label", p.name);
      e.onclick = () => { stop(); show(p); }; return new ml.Marker({ element: e }).setLngLat([p.lng, p.lat]).addTo(map); });
  }
  /** The nearest one not shown yet comes up as they pass it */
  function look(ll) {
    if (talking || Date.now() - up < STAY && now) return;
    const next = places.filter((p) => !seen.has(p.id)).map((p) => ({ p, m: metres(ll, [p.lng, p.lat]) })).filter((n) => n.m < (n.p.r ?? 220)).sort((a, b) => (b.p.star ? 1 : 0) - (a.p.star ? 1 : 0) || a.m - b.m)[0];
    if (next) { show(next.p); if (aloud && !hushed) say(); }
  }
  function show(p) {
    now = p; up = Date.now(); seen.add(p.id); const own = p.lang === T.lang, s = $(".tsight");
    s.innerHTML = `${p.img ? `<img src="${x.esc(p.img)}" alt="">` : ""}<div><h3>${x.esc(p.name)}</h3><p ${own ? "" : 'lang="en" dir="ltr"'}>${x.esc(p.text)}</p>${globalThis.speechSynthesis ? `<div class="tdo"><button type="button" class="btn alt" data-say></button><label><input type="checkbox" ${aloud ? "checked" : ""}> ${x.esc(T.aloud)}</label></div>` : ""}${p.star && p.lang === "en" ? "" : "<small>Wikipedia</small>"}</div>`;
    if (!globalThis.speechSynthesis) return;
    label(); s.querySelector("[data-say]").onclick = () => (talking ? stop() : say()); s.querySelector("input").onchange = (e) => { aloud = e.target.checked; if (!aloud) stop(); else if (!talking) say(); };
  }
  const label = () => { const b = $("[data-say]"); if (b) b.textContent = talking ? `■ ${T.stop}` : `🔊 ${T.listen}`; };
  function say() {
    if (!now) return; stop(); const u = new SpeechSynthesisUtterance(`${now.name}. ${now.text}`); u.lang = VOICE[now.lang] ?? "en-GB";
    u.onend = u.onerror = () => { if (mine === u) { talking = false; mine = null; label(); } }; mine = u; talking = true; label(); speechSynthesis.speak(u);
  }
  let mine = null;
  function stop() { if (!talking) return; mine = null; talking = false; speechSynthesis.cancel(); label(); }

  /** Where they're going, once they've sent it */
  function place() {
    if (!map) return; const d = x.dest(); flag?.remove(); flag = null; if (!d) return;
    const e = document.createElement("div"); e.className = "tflag"; e.innerHTML = FLAG; flag = new ml.Marker({ element: e, anchor: "bottom" }).setLngLat([d.lng, d.lat]).addTo(map);
  }
  return { open, place, ride, rideOver, on: () => on, guide: () => on && sights, /** They're talking to the driver: nothing is read out over it */ hush(yes) { hushed = yes; if (yes) stop(); } };
}
