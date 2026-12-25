// Sat-nav helpers for the driver app's new look (from the Taxi Code app): the cab glides along the road between GPS
// fixes, address search with suggestions and recent places, and whether it's day or night for the map.
// Coordinates are [longitude, latitude].

const scaleFor = (lat) => ({ kx: 111320 * Math.cos((lat * Math.PI) / 180), ky: 110540 });
export function pointDistance(a, b) {
  const { kx, ky } = scaleFor(a[1]);
  return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * ky);
}
function routeLength(c) { let n = 0; for (let i = 1; i < c.length; i++) n += pointDistance(c[i - 1], c[i]); return n; }

/** Nearest point on the route: how far along it that is, and how far off it the cab is (metres). */
export function routeProgress(coords, lat, lng) {
  if (!coords || coords.length < 2) return { traveled: 0, offRoute: Infinity, point: [lng, lat] };
  const { kx, ky } = scaleFor(coords[0][1]), px = lng * kx, py = lat * ky;
  let acc = 0, best = Infinity, along = 0, point = [lng, lat];
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1], b = coords[i], dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * ky, len2 = dx * dx + dy * dy;
    const f = len2 ? Math.min(1, Math.max(0, ((px - a[0] * kx) * dx + (py - a[1] * ky) * dy) / len2)) : 0;
    const d = Math.hypot(px - a[0] * kx - dx * f, py - a[1] * ky - dy * f), len = Math.sqrt(len2);
    if (d < best) { best = d; along = acc + len * f; point = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]; }
    acc += len;
  }
  return { traveled: along, offRoute: best, point };
}

/** For a run-through: the point and heading any number of metres along the route. */
export function alongRoute(coords) {
  const ends = [0]; for (let i = 1; i < coords.length; i++) ends.push(ends[i - 1] + pointDistance(coords[i - 1], coords[i]));
  const total = ends[ends.length - 1];
  return { total, at(m) {
    const d = Math.max(0, Math.min(total, m));
    let i = 1; while (i < coords.length - 1 && (ends[i] < d || ends[i] === ends[i - 1])) i++;
    const a = coords[i - 1], b = coords[i] ?? a, len = ends[i] - ends[i - 1], f = len ? (d - ends[i - 1]) / len : 0;
    const course = (Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI;
    return { point: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], bearing: (course + 360) % 360 };
  } };
}

export const angleDelta = (from, to) => ((((to - from + 540) % 360) + 360) % 360) - 180;
/** The map's heading glides towards the cab's instead of snapping at each corner. */
export function easeBearing(current, target, ms, settle = 320) {
  if (current === null || !Number.isFinite(current)) return target;
  return (((current + angleDelta(current, target) * (1 - Math.exp(-Math.max(0, ms) / settle))) % 360) + 360) % 360;
}
export function interpolatePose(from, to, fraction) {
  const f = Math.max(0, Math.min(1, fraction));
  return { longitude: from.longitude + (to.longitude - from.longitude) * f, latitude: from.latitude + (to.latitude - from.latitude) * f,
    bearing: from.bearing + angleDelta(from.bearing, to.bearing) * f };
}
/** The stretch of the route between two fixes, or null: poor or off-route GPS is never pulled onto the planned road. */
export function roadMotionPath(from, fix, coords) {
  if (!coords || coords.length < 2 || fix.accuracy == null || fix.accuracy > 30) return null;
  const a = routeProgress(coords, from.latitude, from.longitude), b = routeProgress(coords, fix.latitude, fix.longitude);
  const ok = Math.max(8, Math.min(20, fix.accuracy)), travel = b.traveled - a.traveled;
  const direct = pointDistance([from.longitude, from.latitude], [fix.longitude, fix.latitude]);
  if (a.offRoute > ok || b.offRoute > ok || travel < 1 || travel > 250 || travel > Math.max(30, direct * 2)) return null;
  const path = [a.point], { kx, ky } = scaleFor(coords[0][1]);
  let at = 0;
  for (let i = 1; i < coords.length; i++) {
    at += Math.hypot((coords[i][0] - coords[i - 1][0]) * kx, (coords[i][1] - coords[i - 1][1]) * ky);
    if (at > a.traveled + 0.01 && at < b.traveled - 0.01) path.push(coords[i]);
  }
  return [...path, b.point];
}
/** Moves through every corner of the road, rather than cutting across a turn. */
export function interpolateRoadPose(path, from, to, fraction) {
  const f = Math.max(0, Math.min(1, fraction));
  if (path.length < 2) return interpolatePose(from, to, f);
  if (f === 1) { const e = path[path.length - 1]; return { ...to, longitude: e[0], latitude: e[1] }; }
  let left = routeLength(path) * f;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], len = pointDistance(a, b);
    if (len > 0 && (left <= len || i === path.length - 1)) {
      const s = Math.min(1, left / len), course = (Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI;
      return { longitude: a[0] + (b[0] - a[0]) * s, latitude: a[1] + (b[1] - a[1]) * s, bearing: from.bearing + angleDelta(from.bearing, course) * Math.min(1, f * 4) };
    }
    left -= len;
  }
  return to;
}
/** How long the cab takes to glide to a new fix; 0 means jump (first fix, a long gap or a big leap). */
export function motionDuration(prev, next) {
  if (!prev) return 0;
  const gap = (next.timestamp ?? 0) - (prev.timestamp ?? 0);
  if (gap > 15000 || pointDistance([prev.longitude, prev.latitude], [next.longitude, next.latitude]) > 200) return 0;
  return Math.min(1000, Math.max(200, gap || 1000));
}
/** Which way the cab points: its course, keeping the last one when it's standing still or the GPS is poor. */
export function visualBearing(prev, next, fallback) {
  if ((next.accuracy ?? 0) > 60 || (next.speed != null && next.speed < 1)) return fallback;
  if (next.heading != null && Number.isFinite(next.heading)) return next.heading;
  if (!prev) return fallback;
  const d = pointDistance([prev.longitude, prev.latitude], [next.longitude, next.latitude]);
  if (d < Math.max(5, Math.min(20, (next.accuracy ?? 0) / 2))) return fallback;
  const dx = (next.longitude - prev.longitude) * Math.cos((next.latitude * Math.PI) / 180);
  return ((Math.atan2(dx, next.latitude - prev.latitude) * 180) / Math.PI + 360) % 360;
}

// ---------- address search: postcodes from postcodes.io, streets and places from Photon (OpenStreetMap). Free, no key ----------
export function ukPostcode(q) {
  const m = String(q).trim().toUpperCase().match(/^([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})?$/);
  return m ? { out: m[1], full: m[2] ? `${m[1]} ${m[2]}` : "" } : null;
}
export function splitHouseNumber(q) {
  const m = String(q).trim().match(/^(\d+[a-z]?)(?:\s+|,\s*)(.*)$/i);
  return m ? { door: m[1].toUpperCase(), rest: m[2].trim() } : { door: "", rest: String(q).trim() };
}
/** Enough typed to look up: a postcode, a door number and two letters, or three letters. */
export function canSuggest(q) {
  if (ukPostcode(q)) return true;
  const { door, rest } = splitHouseNumber(q);
  return door ? /[a-z]{2,}/i.test(rest) : /[a-z]{3,}/i.test(rest);
}
export function photonPlaces(j) {
  const seen = new Set();
  return (j?.features ?? []).flatMap(({ properties: p, geometry: g }) => {
    const c = g?.coordinates;
    if (p?.countrycode?.toUpperCase() !== "GB" || !Number.isFinite(c?.[0]) || !Number.isFinite(c?.[1])) return [];
    const parts = [p.name, [p.housenumber, p.street].filter(Boolean).join(" "), p.district, p.city || p.town || p.village, p.postcode];
    const label = [...new Set(parts.filter((v) => typeof v === "string" && v.trim()))].join(", ");
    if (!label || seen.has(label)) return [];
    seen.add(label); return [{ label, lng: c[0], lat: c[1] }];
  }).slice(0, 5);
}
export async function suggestPlaces(q, near, signal) {
  const pc = ukPostcode(q);
  if (pc) {
    try {
      const r = await fetch(pc.full ? `https://api.postcodes.io/postcodes/${encodeURIComponent(pc.full)}` : `https://api.postcodes.io/outcodes/${pc.out}`, { signal });
      const x = r.ok ? (await r.json()).result : null;
      if (Number.isFinite(x?.longitude) && Number.isFinite(x?.latitude)) {
        const town = [].concat(x.admin_district ?? [])[0];
        return [{ label: [pc.full ? x.postcode : x.outcode, town].filter(Boolean).join(", "), lng: x.longitude, lat: x.latitude }];
      }
    } catch (e) { if (signal?.aborted) throw e; }
  }
  const { door, rest } = splitHouseNumber(q);
  // where the cab is goes only roughly (about half a mile), to put near places first
  const p = new URLSearchParams({ q: rest, bbox: "-8.7,49.8,1.8,60.9", lat: near[1].toFixed(2), lon: near[0].toFixed(2), limit: "10", lang: "en" });
  const r = await fetch(`https://photon.komoot.io/api/?${p}`, { signal });
  if (!r.ok) throw new Error("Address search isn't answering. Try the postcode.");
  const hits = photonPlaces(await r.json());
  return door ? hits.map((h) => (/^\d/.test(h.label) ? h : { ...h, label: `${door} ${h.label}` })) : hits;
}
// The last five places navigated to, kept on this phone only
const RECENT = "cabdesk.recentPlaces";
export function readRecent() {
  try { const l = JSON.parse(localStorage.getItem(RECENT) || "[]"); return Array.isArray(l) ? l.filter((a) => a?.label && Number.isFinite(a.lat) && Number.isFinite(a.lng)).slice(0, 5) : []; } catch { return []; }
}
export function rememberRecent(a) {
  try { localStorage.setItem(RECENT, JSON.stringify([{ label: a.label, lat: a.lat, lng: a.lng }, ...readRecent().filter((r) => r.label !== a.label)].slice(0, 5))); } catch {}
}

/** Is the sun up? Good to a few minutes, which is plenty for switching the map between day and night. */
export function sunUp(d = new Date(), lat = 51.5, lng = -0.12) {
  const rad = Math.PI / 180, day = d.getTime() / 864e5 - 10957.5;   // days since 1 Jan 2000, noon
  const g = (357.529 + 0.98560028 * day) * rad, l = (280.459 + 0.98564736 * day + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, e = 23.439 * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), dec = Math.asin(Math.sin(e) * Math.sin(l));
  const hour = ((280.46061837 + 360.98564736629 * day + lng) * rad) - ra;
  return Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(hour)) > -0.833 * rad;
}

// ---------- which lane to be in (from the Taxi Code app) ----------
// The lanes come with the route itself, left to right, each with its arrows and whether it's right for this turn. Only the
// junction at this exact turn counts, never a later one on the same road; anything missing, odd or with no right lane shows nothing.
const LANE = { straight: "M16 29V5M10 11l6-6 6 6", left: "M16 29V15H5M11 9l-6 6 6 6", right: "M16 29V15h11M21 9l6 6-6 6", "slight left": "M16 29V18L6 8M6 17V8h9", "slight right": "M16 29V18L26 8M17 8h9v9",
  "sharp left": "M16 29V8L5 19M5 10v9h9", "sharp right": "M16 29V8l11 11M18 19h9v-9", uturn: "M22 29V12c0-10-14-10-14 0v9M2 15l6 6 6-6", none: "M16 29V5" };
export function lanesAtTurn(step) {
  if (!step || /^(arrive|depart)$/.test(step.maneuver?.type)) return [];
  const x = step.intersections?.[0], at = step.maneuver?.location, here = x?.location, lanes = x?.lanes;
  if (![at, here].every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) || Math.abs(at[0] - here[0]) > 1e-4 || Math.abs(at[1] - here[1]) > 1e-4) return [];
  if (!Array.isArray(lanes) || !lanes.length || lanes.length > 12) return [];
  if (!lanes.every((l) => typeof l?.valid === "boolean" && Array.isArray(l.indications) && l.indications.length && l.indications.every((i) => Object.hasOwn(LANE, i)))) return [];
  return lanes.some((l) => l.valid && l.indications.some((i) => i !== "none")) ? lanes : [];
}
export const lanesHtml = (lanes) => lanes.map((l, i) => `<span role="img" class="${l.valid ? "ok" : ""}" aria-label="Lane ${i + 1} from the left: ${l.indications.map((x) => x === "none" ? "no arrow" : x === "uturn" ? "U-turn" : x).join(" or ")}, ${l.valid ? "right for this turn" : "not for this turn"}"><svg viewBox="0 0 32 34" aria-hidden="true">${l.indications.map((x) => `<path d="${LANE[x]}"/>`).join("")}</svg></span>`).join("");
