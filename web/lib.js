// Shared bits for every TaxiDesk page.
import "./vendor/supabase-2.119.2.js";   // supabase-js, kept in the site so pages never depend on a CDN
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import "./address.js";   // address suggestions on every pick-up, drop-off and stop box
import { BUILD } from "./build.js";

// Read before Supabase tidies the address: did they arrive from a "reset your password" email, or from an email
// link that had run out? (Supabase puts #type=recovery or #error_description=... on the end of the address.)
const landing = new URLSearchParams(location.hash.slice(1));
export const authLanding = { recovery: landing.get("type") === "recovery", error: landing.get("error_description") };
export const sb = globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, detectSessionInUrl: true } });
export const FN = `${SUPABASE_URL}/functions/v1`;

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const money = (p) => p == null ? "" : `£${(Number(p) / 100).toLocaleString("en-GB", { minimumFractionDigits: Number(p) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const pence = (v) => Math.round(parseFloat(String(v ?? "").replace(/[£,\s]/g, "")) * 100) || 0;
export const when = (iso) => iso ? new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
// Made once: these are slow to set up, and a screen of jobs says dozens of times and days
const HHMM = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }), DAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });
const said = (f, iso) => { const d = new Date(iso); return isNaN(d) ? "Invalid Date" : f.format(d); };
export const hhmm = (iso) => iso ? said(HHMM, iso) : "";
export const day = (iso) => iso ? said(DAY, iso) : "";
export const dateOnly = (iso) => iso ? new Date(iso).toLocaleDateString("en-GB") : "";
/** datetime-local value <-> ISO, in the browser's own time (London for the office) */
export const toLocalInput = (iso) => { if (!iso) return ""; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
export const fromLocalInput = (v) => v ? new Date(v).toISOString() : null;
export const phone = (v) => { let d = String(v ?? "").replace(/\D/g, ""); if (d.startsWith("00")) d = d.slice(2); if (d.startsWith("0")) d = "44" + d.slice(1); return d; };

let toastT;
export function toast(msg, bad = false) {
  let t = $(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); document.body.append(t); }
  t.textContent = msg; t.style.background = bad ? "var(--brick)" : ""; t.classList.add("on");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), bad ? 6000 : 3000);
}

/** Throws a readable error for a Supabase result. */
export function must({ data, error }) {
  if (error) throw new Error(error.message?.replace(/^.*?ERROR:\s*/, "") || "Something went wrong");
  return data;
}

/** Office actions that send WhatsApp messages. */
export async function dispatch(action, body) {
  const { data: { session } } = await sb.auth.getSession();
  const r = await fetch(`${FN}/dispatch`, { method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY,
    Authorization: `Bearer ${session?.access_token}` }, body: JSON.stringify({ action, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Failed (${r.status})`);
  return j;
}

export async function publicApi(params, body) {
  const r = await fetch(`${FN}/public${params ? `?${new URLSearchParams(params)}` : ""}`, body ? {
    method: "POST", keepalive: body.end === true, headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY }, body: JSON.stringify(body) } : { headers: { apikey: SUPABASE_KEY } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Failed (${r.status})`);
  return j;
}

/** UK postcode in an address -> {lat, lng} (postcodes.io, free). */
const GEO = new Map();   // postcode -> promise of {lat, lng} or null, so each postcode is looked up once per visit
export async function geocode(text) {
  const m = String(text ?? "").toUpperCase().match(/\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/);
  if (!m) return null;
  const key = m[1] + m[2];
  if (!GEO.has(key)) GEO.set(key, (async () => {
    try {
      const r = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(key)}`);
      const j = await r.json();
      return j.result ? { lat: j.result.latitude, lng: j.result.longitude } : null;
    } catch { GEO.delete(key); return null; }
  })());
  return GEO.get(key);
}

export function dialog(html, onOpen) {
  const d = document.createElement("dialog");
  d.innerHTML = html;
  document.body.append(d);
  d.addEventListener("close", () => d.remove());
  d.showModal();
  onOpen?.(d);
  return d;
}

export const form = (el) => Object.fromEntries(new FormData(el).entries());

// ---------- vehicle type, features and how many cabs ----------
export const VEHICLES = {
  TX: { name: "LEVC TX (electric black cab)", short: "LEVC TX", seats: 6, bags: 4 },
  VITO: { name: "Mercedes Vito taxi (most luggage)", short: "Mercedes Vito", seats: 6, bags: 5 },
  TX4: { name: "TX4 black cab", short: "TX4", seats: 5, bags: 3 },
  DYN: { name: "Nissan Dynamo (electric)", short: "Nissan Dynamo", seats: 5, bags: 3 },
};
export const FEATURES = [["carpet", "Carpets"], ["privacy", "Privacy glass"], ["wifi", "Wifi"], ["charger", "Phone chargers"], ["child", "Child seats"],
  ["swivel", "Swivel seat (easier to get in)"], ["card", "Pay by card in the cab"], ["zec", "Electric"], ["plain", "Plain black, no adverts"]];

/** Cabs needed for this many people and cases in this vehicle type ("" = any black cab, sized as an LEVC TX). */
export function cabsFor(pax, bags, type) {
  const v = VEHICLES[type] ?? VEHICLES.TX;
  return Math.max(1, Math.ceil((Number(pax) || 1) / v.seats), Math.ceil((Number(bags) || 0) / v.bags));
}

/** Vehicle type, features and the cab suggestion, for any trip form that has pax, bags and cabs_needed fields. */
export function vehicleFields(sel = {}) {
  return `<label class="f">Vehicle type<select name="vehicle_type"><option value="">Any black cab</option>${Object.entries(VEHICLES).map(([k, v]) => `<option value="${k}" ${sel.vehicle_type === k ? "selected" : ""}>${v.name}</option>`).join("")}</select></label>
    <div style="grid-column:1/-1"><span class="note" style="font-weight:600">Features you want in the cab (optional)</span>
      <div class="chips" style="margin-top:4px">${FEATURES.map(([k, n]) => `<label class="chip ${(sel.wants ?? []).includes(k) ? "on" : ""}"><input type="checkbox" class="hide" name="wants" value="${k}" ${(sel.wants ?? []).includes(k) ? "checked" : ""}>${n}</label>`).join("")}</div></div>
    <p class="msg" data-suggest style="grid-column:1/-1;margin:0"></p>`;
}

export function wireVehicleFields(f) {
  f.querySelectorAll(".chip input").forEach((i) => (i.onchange = () => i.parentElement.classList.toggle("on", i.checked)));
  const cabs = f.elements.cabs_needed, tip = f.querySelector("[data-suggest]");
  let touched = false;
  cabs.addEventListener("input", (e) => { if (e.isTrusted) touched = true; });
  const update = () => {
    const pax = Number(f.elements.pax.value) || 1, bags = Number(f.elements.bags.value) || 0, type = f.elements.vehicle_type.value;
    const n = cabsFor(pax, bags, type), v = VEHICLES[type] ?? VEHICLES.TX;
    if (!touched) cabs.value = n;
    let t = `For ${pax} ${pax === 1 ? "person" : "people"}${bags ? ` and ${bags} case${bags === 1 ? "" : "s"}` : ""} we suggest <b>${n} cab${n === 1 ? "" : "s"}</b> (each ${esc(v.short)} takes up to ${v.seats} people and ${v.bags} cases).`;
    const vito = cabsFor(pax, bags, "VITO");
    if (type !== "VITO" && vito < n) t += ` In Mercedes Vito taxis, ${vito} would do.`;
    if (touched && Number(cabs.value) < n) t += ` <span class="err">You've asked for ${cabs.value}, which may not fit everyone.</span>`;
    tip.innerHTML = t;
  };
  ["pax", "bags", "vehicle_type", "cabs_needed"].forEach((k) => f.elements[k].addEventListener("input", update));
  f.elements.vehicle_type.addEventListener("change", update);
  update();
}

export const wantsOf = (f) => new FormData(f).getAll("wants");

// ---------- vias: stops between pickup and drop-off ----------
export const MAX_VIAS = 5;
/** The "Stops on the way" block for a trip form: one box per stop, "+ Add a stop", and × to remove one. */
export function viaFields(list = [], label = "Stops on the way (optional): more pickups or drops, in order") {
  return `<div class="vias" data-vias style="grid-column:1/-1"><span class="note" style="font-weight:600">${esc(label)}</span>
    <div data-vlist>${(list ?? []).map(viaRow).join("")}</div>
    <button type="button" class="btn alt sm" data-vadd style="margin-top:6px">+ Add a stop</button></div>`;
}
const viaRow = (v = "") => `<div class="via" style="display:flex;gap:6px;margin-top:4px"><input name="via" value="${esc(v)}" maxlength="200" placeholder="Address with postcode" aria-label="Stop" style="flex:1">
  <button type="button" class="btn alt" data-vdel aria-label="Remove this stop" title="Remove this stop">×</button></div>`;
export function wireVias(f, onChange) {
  const box = f.querySelector("[data-vias]");
  if (!box) return;
  const list = box.querySelector("[data-vlist]"), add = box.querySelector("[data-vadd]");
  const sync = () => { add.hidden = list.children.length >= MAX_VIAS; list.querySelectorAll(".via input").forEach((i, n) => i.setAttribute("aria-label", `Stop ${n + 1}`)); };
  add.onclick = () => { list.insertAdjacentHTML("beforeend", viaRow()); sync(); list.lastElementChild.querySelector("input").focus(); };
  list.addEventListener("click", (e) => { const b = e.target.closest("[data-vdel]"); if (b) { b.parentElement.remove(); sync(); onChange?.(); } });
  if (onChange) list.addEventListener("change", onChange);
  sync();
}
/** The stops typed in a form, in order, blanks left out. */
export const viasOf = (f) => new FormData(f).getAll("via").map((x) => String(x).trim()).filter(Boolean).slice(0, MAX_VIAS);
/** "A → stop → B" for lists and messages. */
export const routeText = (pickup, vias, dropoff, sep = " → ") => [pickup, ...(vias ?? []), dropoff].join(sep);
/** Every point of the trip in order (pickup, stops, drop-off), or null if any of them has no postcode we can find. */
export async function geocodeRoute(pickup, vias, dropoff) {
  const pts = await Promise.all([pickup, ...(vias ?? []), dropoff].map(geocode));
  return pts.every(Boolean) ? pts : null;
}
/** Road miles along the points, leg by leg. */
export const routeMiles = (pts) => (pts ?? []).slice(1).reduce((n, p, i) => n + roadMiles(pts[i], p), 0);
export const describeWants = (type, wants) => [type ? VEHICLES[type]?.short : null, ...(wants ?? []).map((k) => FEATURES.find(([x]) => x === k)?.[1].replace(/ \(.*\)$/, ""))].filter(Boolean).join(", ");

// ---------- fares ----------
/** Road miles between two points (straight line x 1.3, like the matching in the database). */
export const roadMiles = (a, b) => {
  const r = (x) => (x * Math.PI) / 180, dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return (2 * 6371 * Math.asin(Math.sqrt(h)) * 1.3) / 1.609;
};
export const AIRPORTS = /heathrow|gatwick|stansted|luton|london city airport|\bLCY\b|\bLHR\b|\bLGW\b|\bSTN\b|\bLTN\b|southend airport/i;
export const TARIFF_DEFAULT = { base_pence: 400, per_mile_pence: 350, min_pence: 1500, night_pct: 20, airport_pence: 0, stop_pence: 0, fixed: [], zones: [] };

/** Does an address match a place? A postcode district (W1, SW1A, E14) matches that district and its sub-districts
 *  but not a longer one (W1 matches "W1K 2AB", not "W10"); any other text matches anywhere in the address. */
export function placeMatches(address, place) {
  const a = String(address ?? "").toUpperCase(), p = String(place ?? "").trim().toUpperCase();
  if (!p) return false;
  if (/^[A-Z]{1,2}[0-9][0-9A-Z]?$/.test(p)) return new RegExp(`(^|[^A-Z])${p}(?![0-9])`).test(a);
  return a.includes(p);
}
/** A side of a fixed price is a zone name (from the tariff's zones) or a single place. */
const sideMatches = (address, side, zones) => {
  const z = (zones ?? []).find((x) => String(x.name ?? "").trim().toLowerCase() === String(side ?? "").trim().toLowerCase());
  return z ? (z.places ?? []).some((pl) => placeMatches(address, pl)) : placeMatches(address, side);
};
/** The first fixed price in the list that fits the trip, either way round. */
export function findFixed(list, pickup, dropoff, zones) {
  return (list ?? []).find((f) => f.a && f.b && Number(f.pence) > 0 &&
    ((sideMatches(pickup, f.a, zones) && sideMatches(dropoff, f.b, zones)) || (sideMatches(pickup, f.b, zones) && sideMatches(dropoff, f.a, zones))));
}
/** Text form used in the settings and client screens: "a | b | 95" per line. */
export const fixedToText = (list) => (list ?? []).map((x) => `${x.a} | ${x.b} | ${(Number(x.pence) / 100).toFixed(2)}`).join("\n");
export const fixedFromText = (text, toPence) => String(text ?? "").split(/\n/).map((l) => l.split("|").map((x) => x.trim()))
  .filter((x) => x.length === 3 && x[0] && x[1] && toPence(x[2]) > 0).map(([a, b, p]) => ({ a, b, pence: toPence(p) }));
/** Zones: "Name: place, place" per line. */
export const zonesToText = (zones) => (zones ?? []).map((z) => `${z.name}: ${(z.places ?? []).join(", ")}`).join("\n");
export const zonesFromText = (text) => String(text ?? "").split(/\n/).map((l) => l.split(":")).filter((x) => x.length >= 2 && x[0].trim())
  .map(([n, ...rest]) => ({ name: n.trim(), places: rest.join(":").split(",").map((s) => s.trim()).filter(Boolean) })).filter((z) => z.places.length);

/**
 * Suggested price for one cab, from the company's tariff (settings.tariff):
 * the client's own fixed price if one matches, then the firm's fixed prices (either direction, places or zones),
 * otherwise base + miles, at least the minimum, plus the night and weekend percentage (8pm to 6am, and all of
 * Saturday and Sunday), plus the airport fee.
 * With stops on the way (vias), fixed prices don't apply: the miles are counted leg by leg through every stop,
 * and the tariff's charge per stop is added.
 * Returns {pence, how} or {error} when the postcodes can't be found.
 */
export async function suggestFare(tariff, pickup, dropoff, atIso, client = null, vias = []) {
  const t = { ...TARIFF_DEFAULT, ...(tariff ?? {}) }, stops = (vias ?? []).filter((v) => String(v ?? "").trim());
  if (!stops.length) {
    const own = client && findFixed(client.fixed_prices, pickup, dropoff, t.zones);
    if (own) return { pence: Number(own.pence), how: `${client.alias ?? "Client"}'s price: ${own.a} ↔ ${own.b}` };
    const fixed = findFixed(t.fixed, pickup, dropoff, t.zones);
    if (fixed) return { pence: Number(fixed.pence), how: `Fixed price: ${fixed.a} ↔ ${fixed.b}` };
  }
  const pts = await geocodeRoute(pickup, stops, dropoff);
  if (!pts) return { error: stops.length ? "Add a postcode to the pickup, drop-off and every stop to work out the fare." : "Add a postcode to both addresses to work out the fare." };
  const miles = routeMiles(pts), at = new Date(atIso ?? Date.now()), h = at.getHours(), wkend = [0, 6].includes(at.getDay());
  let p = Math.max(Number(t.min_pence), Number(t.base_pence) + Math.round(miles * Number(t.per_mile_pence)));
  const unsocial = h >= 20 || h < 6 || wkend;
  if (unsocial && t.night_pct) p = Math.round(p * (1 + Number(t.night_pct) / 100));
  const stopFee = Number(t.stop_pence) > 0 ? stops.length * Number(t.stop_pence) : 0;
  p += stopFee;
  const airport = Number(t.airport_pence) > 0 && [pickup, ...stops, dropoff].some((x) => AIRPORTS.test(x));
  if (airport) p += Number(t.airport_pence);
  p = Math.round(p / 50) * 50;   // to the nearest 50p
  const via = stops.length ? ` via ${stops.length} stop${stops.length === 1 ? "" : "s"}${stopFee ? " (stop charge added)" : ""}` : "";
  return { pence: p, how: `About ${miles.toFixed(1)} miles${via}${unsocial && t.night_pct ? `, +${t.night_pct}% nights/weekends` : ""}${airport ? ", airport fee" : ""}` };
}

// ---------- trip timings ----------
/** Rough London cab timings: 15 mph average plus 10 minutes to load and unload; travel between jobs adds 5 minutes. */
export const MPH = 15;
export const tripMinutes = (a, b) => (a && b ? Math.max(15, Math.round(10 + (roadMiles(a, b) / MPH) * 60)) : null);
export const travelMinutes = (a, b) => (a && b ? Math.round(5 + (roadMiles(a, b) / MPH) * 60) : null);
/** Trip length through every point (pickup, stops, drop-off), with 5 minutes at each stop on the way. */
export const routeMinutes = (pts) => (pts && pts.length >= 2 ? Math.max(15, Math.round(10 + 5 * (pts.length - 2) + (routeMiles(pts) / MPH) * 60)) : null);

// ---------- Date and time boxes ----------
// Every "date and time" box becomes a date box plus hour and minute lists (minutes in steps of 5), each with
// ▲ ▼ buttons, instead of the browser's own scrolling time columns that people didn't know they could scroll.
// The original box stays in the form, hidden, and holds the value as before, so every form reads it unchanged.
// A time already saved off the 5s (say 10:12) is kept as it is.
const two = (n) => String(n).padStart(2, "0");
function upgradeDateTime(inp) {
  inp.dataset.dt = "1";
  const [d0, t0] = (inp.value || "").split("T");
  const [h0, m0] = (t0 || "").split(":");
  const req = inp.required;
  const opts = (vals, cur) => `<option value="">--</option>${[...new Set([...vals, ...(cur && !vals.includes(cur) ? [cur] : [])])].sort().map((v) => `<option ${v === cur ? "selected" : ""}>${v}</option>`).join("")}`;
  const box = document.createElement("span");
  box.className = "dt";
  box.innerHTML = `<input type="date" ${req ? "required" : ""} value="${d0 || ""}" aria-label="Date">
    <span class="dtt"><span class="dtu"><select aria-label="Hour">${opts(Array.from({ length: 24 }, (_, i) => two(i)), h0)}</select><span class="dta"><button type="button" data-s="-1" aria-label="Earlier hour">▲</button><button type="button" data-s="1" aria-label="Later hour">▼</button></span></span>
    <b>:</b>
    <span class="dtu"><select aria-label="Minutes">${opts(Array.from({ length: 12 }, (_, i) => two(i * 5)), m0)}</select><span class="dta"><button type="button" data-s="-1" aria-label="5 minutes earlier">▲</button><button type="button" data-s="1" aria-label="5 minutes later">▼</button></span></span></span>`;
  inp.type = "hidden";
  inp.after(box);
  const [date, hh, mm] = [box.querySelector("[type=date]"), ...box.querySelectorAll("select")];
  const sync = () => {
    const anyTime = hh.value || mm.value;
    if (date.value && !hh.value) hh.value = "09";   // a date with no time yet starts at 09:00
    if (date.value && !mm.value) mm.value = "00";
    inp.value = date.value ? `${date.value}T${hh.value}:${mm.value}` : "";
    date.setCustomValidity(!date.value && anyTime ? "Pick a date as well as a time" : "");
    inp.dispatchEvent(new Event("input", { bubbles: true })); inp.dispatchEvent(new Event("change", { bubbles: true }));
  };
  [date, hh, mm].forEach((x) => x.addEventListener("change", sync));
  box.querySelectorAll(".dtu").forEach((u) => u.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
    const s = u.querySelector("select"), n = s.options.length - 1;   // option 0 is "--"
    let i = s.selectedIndex + Number(b.dataset.s);
    if (i < 1) i = n; if (i > n) i = 1;   // wraps round: 23 -> 00, 55 -> 00
    s.selectedIndex = i; sync();
  })));
}
function upgradeDateTimes(root) {
  if (root.matches?.('input[type="datetime-local"]:not([data-dt])')) upgradeDateTime(root);
  root.querySelectorAll?.('input[type="datetime-local"]:not([data-dt])').forEach(upgradeDateTime);
}
if (typeof document !== "undefined") {
  const go = () => { upgradeDateTimes(document); new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && upgradeDateTimes(n)))).observe(document.body, { childList: true, subtree: true }); };
  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", go) : go();
}

// ---------- new versions ----------
// Each publish writes version.json: the commit, and the site's files. The office and the driver app look at it every
// two minutes (and when they come back on screen) and offer Refresh when a newer version is out. refresh() fetches the
// files this page uses fresh first, so the reload doesn't come from the browser's cache. The button pressed shows it at
// once and stays busy until the new page opens. With no signal the page stays as it is, and refresh() answers false.
const latestVersion = async (signal) => { const r = await fetch(`version.json?t=${Date.now()}`, { cache: "no-store", signal }); return r.ok ? r.json() : null; };
let refreshing = false;
export async function refresh(b = null) {
  if (refreshing) return true;
  refreshing = true; b?.classList.add("refreshing"); b?.setAttribute("aria-busy", "true");
  try {
    const signal = AbortSignal.timeout(30_000), v = await latestVersion(signal);
    const here = new URL(".", location.href).href, used = new Set(performance.getEntriesByType("resource").map((e) => e.name.split("?")[0]));
    const all = v?.files ?? [], mine = all.filter((f) => used.has(here + f));   // not the other pages' files; the reload itself checks the page
    await Promise.all((mine.length ? mine : all).map(async (f) => (await fetch(f, { cache: "reload", signal })).arrayBuffer()));   // read to the end, or the reload cuts it off
  } catch {
    refreshing = false; b?.classList.remove("refreshing"); b?.removeAttribute("aria-busy");
    return false;
  }
  location.reload();
  return true;
}
export function watchVersion() {
  if (BUILD === "dev") return;
  const check = async () => {
    try { const v = await latestVersion(); if (v?.v && v.v !== BUILD) newVersionBanner(); } catch {}
  };
  setTimeout(check, 5000); setInterval(check, 120_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
}
function newVersionBanner() {
  if (document.getElementById("newver")) return;
  const d = document.createElement("div"); d.id = "newver"; d.className = "newver"; d.setAttribute("role", "status");
  d.innerHTML = `<span><b>A new version of TaxiDesk is ready.</b></span><button class="btn brick sm">Refresh</button><button class="x" aria-label="Later">✕</button>`;
  d.querySelector(".btn").onclick = async (e) => {
    const b = e.currentTarget, say = d.querySelector("b");
    b.textContent = "Refreshing…"; say.textContent = "Getting the new version.";
    if (!await refresh(b)) { b.textContent = "Try again"; say.textContent = "No signal, so it couldn't refresh."; }
  };
  d.querySelector(".x").onclick = () => d.remove();
  document.body.append(d);
}
