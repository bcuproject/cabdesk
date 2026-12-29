// The map and tourist guide on the passenger's own phone, on the page behind the sticker in the cab (cab.html).
// It uses this phone's own place, so nothing is asked of the driver or the server. That place stays here, but for what's needed to find the sights: Wikipedia is
// asked what is near a spot within about 100 metres of it, and the map's pictures come from OpenFreeMap. No adverts.
import { metres, placesNear } from "./tour-places.js";

const ML = "https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/", STYLE = "https://tiles.openfreemap.org/styles/liberty";
const VOICE = { en: "en-GB", fr: "fr-FR", es: "es-ES", de: "de-DE", it: "it-IT", pt: "pt-PT", nl: "nl-NL", pl: "pl-PL", ru: "ru-RU", tr: "tr-TR", ar: "ar-SA", hi: "hi-IN", zh: "zh-CN", ja: "ja-JP", ko: "ko-KR" };
const FAR = 450, OLD = 180000, STAY = 25000;   // looks again after this many metres, or this long. A sight stays up at least this long
let lib = null;
const load = () => lib ??= new Promise((ok, no) => {
  const css = document.createElement("link"); css.rel = "stylesheet"; css.href = `${ML}maplibre-gl.min.css`;
  const js = document.createElement("script"); js.src = `${ML}maplibre-gl.min.js`; js.onload = () => ok(globalThis.maplibregl); js.onerror = () => { lib = null; no(new Error("no map")); };
  document.head.append(css, js);
});

/** x: { box, T: the words (cab-words.js), esc, dest() → {lat, lng} or null, shut() → it was closed } */
export function makeTour(x) {
  let on = false, map = null, ml = null, me = null, flag = null, pins = [], at = null, watch = null, places = [], from = null, since = 0, busy = false, now = null, up = 0, talking = false, hushed = false;
  let aloud = false; const seen = new Set(), T = x.T, $ = (q) => x.box.querySelector(q);

  async function open() {
    on = true; x.box.hidden = false; x.box.dir = T.rtl ? "rtl" : "ltr"; x.box.lang = T.lang;
    x.box.innerHTML = `<div class="tmap"></div><button type="button" class="tshut" aria-label="Close">✕</button><p class="tnote" role="status" hidden></p><div class="tsight" aria-live="polite"></div>`;
    $(".tshut").onclick = shut;
    x.box.scrollIntoView({ behavior: "smooth", block: "center" });
    if (navigator.geolocation) watch = navigator.geolocation.watchPosition((p) => { at = { latitude: p.coords.latitude, longitude: p.coords.longitude }; note(""); moved(); }, () => { if (!at) note(T.allow); }, { enableHighAccuracy: true, maximumAge: 5000 });
    else note(T.allow);
    try {
      ml = await load(); if (!on) return;
      map = new ml.Map({ container: $(".tmap"), style: STYLE, center: at ? [at.longitude, at.latitude] : [-0.1276, 51.5072], zoom: at ? 15 : 11, attributionControl: { compact: true } });
      map.on("dragstart", () => { follow = false; }); place(); moved(); draw();
    } catch { if (on) $(".tmap").hidden = true; }   // no map: the sights still show
  }
  let follow = true;
  const note = (t) => { const n = $(".tnote"); if (n) { n.hidden = !t; n.textContent = t; } };
  function shut() {
    on = false; stop(); if (watch !== null) navigator.geolocation.clearWatch(watch); watch = null; map?.remove(); map = me = flag = null; pins = []; now = null; from = null; follow = true;
    x.box.hidden = true; x.box.replaceChildren(); x.shut();
  }

  function moved() {
    if (!on || !at) return;
    const ll = [at.longitude, at.latitude];
    if (map) {
      if (!me) { const e = document.createElement("div"); e.className = "tme"; me = new ml.Marker({ element: e }).setLngLat(ll).addTo(map); map.jumpTo({ center: ll, zoom: 15 }); }
      else { me.setLngLat(ll); if (follow) map.easeTo({ center: ll, duration: 900 }); }
    }
    if (!busy && (!from || metres(from, ll) > FAR || Date.now() - since > OLD)) find(ll);
    look(ll);
  }
  async function find(ll) {
    busy = true;
    try { places = await placesNear({ latitude: Number(at.latitude.toFixed(3)), longitude: Number(at.longitude.toFixed(3)) }, T.lang, true); from = ll; since = Date.now(); if (on) { draw(); look([at.longitude, at.latitude]); } }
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
    const e = document.createElement("div"); e.className = "tflag"; e.textContent = "🏁"; flag = new ml.Marker({ element: e }).setLngLat([d.lng, d.lat]).addTo(map);
  }
  return { open, place, on: () => on, /** They're talking to the driver: nothing is read out over it */ hush(yes) { hushed = yes; if (yes) stop(); } };
}
