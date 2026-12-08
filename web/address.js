// Address suggestions as you type, on every pick-up, drop-off and stop box (booking page and office forms).
// Free and keyless by default: London airports and main stations straight away, postcodes from postcodes.io,
// and streets and places from Photon (OpenStreetMap). If GOOGLE_PLACES_KEY is set in config.js, Google Places
// is used for streets and places instead (sessions: typing is free, each address picked is one lookup).
// Every suggestion ends with its postcode where there is one, so distances, prices and airport fees still work.
import { GOOGLE_PLACES_KEY } from "./config.js";

const PLACES = [
  ["Heathrow Airport Terminal 2, TW6 1EW", "lhr"], ["Heathrow Airport Terminal 3, TW6 1QG", "lhr"],
  ["Heathrow Airport Terminal 4, TW6 3XA", "lhr"], ["Heathrow Airport Terminal 5, TW6 2GA", "lhr"],
  ["Gatwick Airport North Terminal, RH6 0PJ", "lgw"], ["Gatwick Airport South Terminal, RH6 0NP", "lgw"],
  ["Stansted Airport, CM24 1RW", "stn"], ["Luton Airport, LU2 9LY", "ltn"], ["London City Airport, E16 2PX", "lcy"],
  ["Southend Airport, SS2 6YF", "sen"],
  ["King's Cross Station, N1 9AL", "kings cross kx"], ["St Pancras International, N1C 4QP", "eurostar"],
  ["Euston Station, NW1 2RT", ""], ["Paddington Station, W2 1HQ", ""], ["Victoria Station, SW1V 1JU", ""],
  ["Waterloo Station, SE1 8SW", ""], ["Liverpool Street Station, EC2M 7QH", ""], ["London Bridge Station, SE1 9SP", ""],
  ["Marylebone Station, NW1 6JJ", ""], ["Charing Cross Station, WC2N 5HF", ""], ["Fenchurch Street Station, EC3M 4AJ", ""],
  ["Cannon Street Station, EC4N 6AP", ""],
].map(([label, alias]) => ({ label, hay: `${label} ${alias} ${label.replace(/.*Terminal (\d).*/, "t$1")}`.toLowerCase().replace(/[',]/g, "") }));
const BOXES = 'input[name="pickup"],input[name="dropoff"],input[name="via"]';
const POSTCODE_START = /^[a-z]{1,2}\d[a-z\d]?(\s*\d[a-z]{0,2})?$/i;
const cache = new Map();   // "source|query" -> promise of suggestions, so retyping or backspacing is instant

const words = (q) => q.toLowerCase().replace(/[',]/g, "").split(/\s+/).filter(Boolean);
function known(q) {
  const w = words(q);
  return PLACES.filter((p) => w.every((x) => p.hay.split(/\s+/).some((h) => h.startsWith(x)))).slice(0, 4).map((p) => ({ label: p.label, kind: /airport/i.test(p.label) ? "✈️" : "🚆" }));
}
const once = (key, fn) => { if (!cache.has(key)) cache.set(key, fn().catch(() => { cache.delete(key); return []; })); return cache.get(key); };

function postcodes(q, signal) {
  const t = q.trim();
  if (!POSTCODE_START.test(t) || t.replace(/\s/g, "").length < 2) return Promise.resolve([]);
  return once(`pc|${t.toUpperCase()}`, async () => {
    const r = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(t)}/autocomplete?limit=5`, { signal });
    const j = await r.json();
    return (j.result ?? []).map((pc) => ({ label: pc, kind: "📮", postcodeOnly: true }));
  });
}

// Photon (OpenStreetMap): UK only, nudged towards London. Its free server is sometimes slow or down, so each
// lookup gets 3 seconds, and after two failures in a row it is left alone for the rest of the visit.
let photonFails = 0;
function photon(q, signal) {
  if (photonFails >= 2) return Promise.resolve([]);
  return once(`ph|${q.toLowerCase()}`, async () => {
    const t = AbortSignal.timeout?.(3000);
    const sig = t && AbortSignal.any ? AbortSignal.any([signal, t]) : signal;
    const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=8&lang=en&lat=51.507&lon=-0.128&bbox=-8.7,49.8,1.8,60.9`, { signal: sig }).catch((e) => { if (!signal.aborted) photonFails++; throw e; });
    if (!r.ok) { photonFails++; throw new Error(`photon ${r.status}`); }
    photonFails = 0;
    const j = await r.json();
    const out = [];
    for (const { properties: p } of j.features ?? []) {
      if (p.countrycode && p.countrycode !== "GB") continue;
      const road = p.street ? `${p.housenumber ? `${p.housenumber} ` : ""}${p.street}` : "";
      const parts = [p.name && p.name !== p.street ? p.name : "", road, p.district ?? p.locality ?? "", p.city ?? p.county ?? "", p.postcode ?? ""];
      const label = [...new Set(parts.map((x) => String(x).trim()).filter(Boolean))].join(", ");
      if (label && !out.some((o) => o.label === label)) out.push({ label, kind: "📍", hasPostcode: !!p.postcode });
    }
    return out.sort((a, b) => b.hasPostcode - a.hasPostcode).slice(0, 6);
  });
}

// Google Places (New), only when a key is set: typing within a session is free, the address picked is one lookup
let gSession = null;
const newSession = () => (crypto.randomUUID?.() ?? String(Math.random()).slice(2));
function google(q, signal) {
  gSession ??= newSession();
  return once(`g|${q.toLowerCase()}`, async () => {
    const r = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
      method: "POST", signal, headers: { "Content-Type": "application/json", "X-Goog-Api-Key": GOOGLE_PLACES_KEY },
      body: JSON.stringify({ input: q, includedRegionCodes: ["gb"], sessionToken: gSession, locationBias: { circle: { center: { latitude: 51.507, longitude: -0.128 }, radius: 50000 } } }),
    });
    const j = await r.json();
    return (j.suggestions ?? []).filter((s) => s.placePrediction).map(({ placePrediction: p }) => ({ label: p.text?.text ?? "", kind: "📍", placeId: p.placeId })).filter((s) => s.label).slice(0, 6);
  });
}
async function googleAddress(s) {   // the full address with postcode, for the one picked
  const r = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(s.placeId)}?sessionToken=${encodeURIComponent(gSession ?? "")}`, { headers: { "X-Goog-Api-Key": GOOGLE_PLACES_KEY, "X-Goog-FieldMask": "displayName,formattedAddress,types" } });
  gSession = null;
  const j = await r.json();
  const addr = String(j.formattedAddress ?? s.label).replace(/, UK$|, United Kingdom$/, "");
  const name = j.displayName?.text;
  return name && !addr.startsWith(name) && !(j.types ?? []).includes("street_address") && !(j.types ?? []).includes("premise") ? `${name}, ${addr}` : addr;
}

let n = 0;
function wire(inp) {
  if (inp.dataset.ac || inp.dataset.noac != null) return;
  inp.dataset.ac = "1";
  const host = inp.parentElement;
  host.classList.add("acwrap");
  const id = `ac${++n}`;
  const list = document.createElement("ul");
  list.className = "aclist"; list.id = id; list.setAttribute("role", "listbox"); list.hidden = true;
  inp.after(list);
  Object.assign(inp, { autocomplete: "off" });
  inp.setAttribute("role", "combobox"); inp.setAttribute("aria-autocomplete", "list"); inp.setAttribute("aria-controls", id); inp.setAttribute("aria-expanded", "false");
  let items = [], at = -1, timer = null, ctl = null, seq = 0;
  const close = () => { list.hidden = true; inp.setAttribute("aria-expanded", "false"); inp.removeAttribute("aria-activedescendant"); at = -1; };
  const paint = () => {
    if (!items.length) return close();
    list.innerHTML = items.map((s, i) => `<li role="option" id="${id}-${i}" aria-selected="${i === at}"><span aria-hidden="true">${s.kind}</span>${s.label.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</li>`).join("")
      + `<li class="acsrc" aria-hidden="true">${GOOGLE_PLACES_KEY ? "Addresses from Google" : "Addresses © OpenStreetMap, postcodes.io"}</li>`;
    list.hidden = false; inp.setAttribute("aria-expanded", "true");
    if (at >= 0) inp.setAttribute("aria-activedescendant", `${id}-${at}`); else inp.removeAttribute("aria-activedescendant");
  };
  const pick = async (s) => {
    close();
    let v = s.label;
    if (s.placeId) { inp.value = s.label; try { v = await googleAddress(s); } catch {} }
    inp.value = v;
    inp.dispatchEvent(new Event("input", { bubbles: true })); inp.dispatchEvent(new Event("change", { bubbles: true }));
    if (s.postcodeOnly) inp.setSelectionRange(0, 0);   // a postcode alone: the cursor goes in front, to type the house and street
    inp.focus();
  };
  const search = () => {
    const q = inp.value.trim(), mine = ++seq;
    const now = known(q);
    items = q.length >= 2 ? now : []; at = -1; paint();
    clearTimeout(timer); ctl?.abort();
    if (q.length < 3) return;
    timer = setTimeout(async () => {
      ctl = new AbortController();
      let pc = [], more = [];
      const show = () => {
        if (mine !== seq || document.activeElement !== inp) return;
        const seen = new Set([...now, ...pc].map((x) => x.label));
        const chosen = at >= 0 ? items[at]?.label : null;
        items = [...now, ...pc, ...more.filter((x) => !seen.has(x.label))].slice(0, 8);
        at = chosen ? items.findIndex((x) => x.label === chosen) : -1; paint();
      };
      // each list shows as soon as it arrives, so a slow source never holds up the others
      await Promise.all([
        postcodes(q, ctl.signal).then((x) => { pc = x; show(); }, () => {}),
        (GOOGLE_PLACES_KEY ? google : photon)(q, ctl.signal).then((x) => { more = x; show(); }, () => {}),
      ]);
    }, 150);
  };
  inp.addEventListener("input", (e) => { if (e.isTrusted) search(); });
  inp.addEventListener("focus", () => { if (inp.value.trim().length >= 2 && !inp.value.includes(",")) search(); });
  inp.addEventListener("blur", () => setTimeout(close, 150));
  inp.addEventListener("keydown", (e) => {
    if (list.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      at = e.key === "ArrowDown" ? (at + 1 < items.length ? at + 1 : 0) : (at > 0 ? at - 1 : items.length - 1);
      paint(); list.children[at]?.scrollIntoView({ block: "nearest" });
    }
    else if (e.key === "Enter" && at >= 0) { e.preventDefault(); pick(items[at]); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  });
  list.addEventListener("mousedown", (e) => e.preventDefault());   // keep focus in the box while choosing
  list.addEventListener("click", (e) => { const li = e.target.closest("li[role=option]"); if (li) pick(items[Number(li.id.split("-").pop())]); });
}

function wireAll(root) {
  if (root.matches?.(BOXES)) wire(root);
  root.querySelectorAll?.(BOXES).forEach(wire);
}
if (typeof document !== "undefined") {
  const go = () => { wireAll(document); new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((x) => x.nodeType === 1 && wireAll(x)))).observe(document.body, { childList: true, subtree: true }); };
  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", go) : go();
}
