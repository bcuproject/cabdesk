// A job's pickup or destination on the map, with the way there, before setting off: tap the address in the job's box (driver-jobs.js). The way to the pickup is
// from the cab; the way to the destination is from the pickup, by the stops, or from the cab once the passenger is on board. Navigate starts the sat nav.
// It has its own line on the map and never touches the sat nav's, so a drive that's going carries on underneath.

const mins = (s) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}`; };
const miles = (m) => { const n = m / 1609.344; return `${n < 9.95 ? n.toFixed(1) : Math.round(n)} miles`; };
const NONE = { type: "FeatureCollection", features: [] };

/** x: { box, esc, map() → the map there, lib() → its library, up() → bring it on screen (false: no map), off() → this device can't draw one, google(place, stops), here() → { lat, lng } or null, geocode(text), road(points) → a route,
 * stretch(at) → how much longer than an empty road, under() → the layer to draw below, find(id) → { pickup, pickupAt, dropoff, dropoffAt, vias, aboard } or null when the job has gone, go(id, to) → the sat nav, flag, pad() → room to leave round it, opened(), closed(again) → again: back to the list } */
export function makeJobMap(x) {
  let on = null;   // { id, to, marks, line, words, bad }
  const spot = async (at, text) => at?.lat != null && at.lng != null ? at : text ? await x.geocode(text).catch(() => null) : null;

  async function show(id, to) {
    const j = x.find(id); if (!j) return;
    const text = to === "pickup" ? j.pickup : j.dropoff; if (!text) return;
    if (x.off()) return x.google(text, to === "pickup" ? [] : j.vias);
    clear(); const mine = on = { id, to, text, marks: [], line: null, words: "Finding it on the map…" };
    if (!await x.up()) { if (on === mine) on = null; return; }
    if (on !== mine) return;
    if (x.off()) { on = null; return x.google(text, to === "pickup" ? [] : j.vias); }
    x.opened(); draw();
    const cab = to === "pickup" || j.aboard, [end, start, ...stops] = await Promise.all([to === "pickup" ? spot(j.pickupAt, j.pickup) : spot(j.dropoffAt, j.dropoff), cab ? x.here() : spot(j.pickupAt, j.pickup), ...(to === "pickup" ? [] : j.vias.map((v) => spot(null, v)))]);
    if (on !== mine) return;
    if (!end) { mine.bad = true; mine.words = "The map can't find this address. Google Maps may."; return draw(); }
    mark(end, to === "pickup" ? "pin" : "flag"); if (start && !cab) mark(start, "pin"); stops.forEach((s, i) => s && mark(s, String(i + 1)));
    mine.words = start ? "Working out the route…" : cab ? "Turn on location to see the way there" : "The map can't find the pickup, so there's no route"; draw(); fit([end, start].filter(Boolean));
    if (!start || stops.some((s) => !s)) { if (start) mine.words = "The map can't find every stop, so there's no route"; return draw(); }
    const r = await x.road([start, ...stops, end].map((p) => [p.lng, p.lat])).catch(() => null); if (on !== mine) return;
    if (!r?.geometry) { mine.words = "Can't get the route just now"; return draw(); }
    mine.line = r.geometry; layer();
    mine.words = `${mins(r.duration * (r.live ? 1 : x.stretch(start)))} · ${miles(r.distance)} from ${cab ? "you" : "the pickup"}`; draw();
    fit(r.geometry.coordinates.map(([lng, lat]) => ({ lng, lat })));
  }
  function mark(at, kind) {
    const el = document.createElement("div"); el.className = kind === "flag" ? "flag-end" : "pu-dot"; if (kind === "flag") el.innerHTML = x.flag; else el.textContent = kind === "pin" ? "P" : kind;
    const Marker = x.lib().Marker; on.marks.push(new Marker({ element: el, anchor: kind === "flag" ? "bottom" : "center" }).setLngLat([at.lng, at.lat]).addTo(x.map()));
  }
  function fit(pts) {
    const lng = pts.map((p) => p.lng), lat = pts.map((p) => p.lat);
    x.map().fitBounds([[Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)]], { padding: x.pad(), maxZoom: 16, pitch: 0, bearing: 0, duration: 600 });
  }
  /** Again after the map changes between day and night, which takes everything off it */
  function layer() {
    const m = x.map(); if (!m) return;
    const data = on?.line ? { type: "Feature", properties: {}, geometry: on.line } : NONE, src = m.getSource("jobway"); if (src) return src.setData(data);
    if (!on?.line) return;
    if (!m.isStyleLoaded()) return void m.once("idle", layer);
    m.addSource("jobway", { type: "geojson", data }); const under = x.under(), layout = { "line-join": "round", "line-cap": "round" };
    m.addLayer({ id: "jobway-edge", type: "line", source: "jobway", layout, paint: { "line-color": "#0b2a5c", "line-width": 11 } }, under);
    m.addLayer({ id: "jobway", type: "line", source: "jobway", layout, paint: { "line-color": "#4c9bff", "line-width": 7 } }, under);
  }
  function draw() {
    const b = x.box; b.hidden = !on; if (!on) { b.innerHTML = ""; return; }
    b.innerHTML = `<button class="jmx" data-jm="shut" aria-label="Close">✕</button><small>${on.to === "pickup" ? "Pickup" : "Destination"}</small><b>${x.esc(on.text)}</b><p role="status">${x.esc(on.words)}</p>
      <div class="jmg">${on.bad ? "" : `<button class="btn brick bigbtn" data-jm="go">Navigate</button>`}<button class="btn ${on.bad ? "brick" : "alt"} bigbtn" data-jm="google">${on.bad ? "Open Google Maps" : "Google Maps"}</button></div>`;
    b.querySelectorAll("[data-jm]").forEach((el) => { el.onclick = () => {
      const { id, to, text } = on, j = x.find(id), how = el.dataset.jm;
      if (how === "google") return x.google(text, to === "pickup" ? [] : j?.vias ?? []);
      close(how === "shut"); if (how === "go" && j) x.go(id, to);
    }; });
  }
  function clear() { on?.marks.forEach((m) => m.remove()); on = null; if (x.map()) layer(); }
  function close(again = false) { if (!on) return; clear(); draw(); x.closed(again); }
  /** After every redraw: gone when its job has gone, or the map isn't on screen any more */
  const check = (seen) => { if (on && (!seen || !x.find(on.id))) close(); };
  return { show, close, layer, check, on: () => !!on };
}
