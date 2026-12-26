// Road, event and train news for the driver app (ideas from BCU Radio), near where the driver is.
//   London: TfL road disruptions (works without a key; TFL_APP_KEY raises TfL's limit).
//   Outside London: TomTom traffic incidents (needs TOMTOM_API_KEY, otherwise nothing).
//   Anywhere: events finishing nearby from Skiddle (needs SKIDDLE_API_KEY, otherwise nothing).
//   Trains: arrivals at the nearest station within half a mile (free National Rail proxy, no key).
// Keys are set in Supabase > Edge Functions > Secrets. Everything is cached for a few minutes so drivers tapping
// the button don't hit the sources each time. Nothing here is per-firm: it's public road and rail information.
import { STATIONS } from "./stations.ts";
import { tomtomKey } from "./traffic.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
type Pt = { lat: number; lng: number };
export interface NewsItem { id: string; kind: "road" | "planned" | "event" | "train"; title: string; detail: string | null; road: string | null;
  lat: number | null; lng: number | null; miles: number | null; severity: string | null; ends_at: string | null; source: string }
export interface TrainBoard { crs: string; name: string; miles: number; due: { at: string; from: string; late: number | null; platform: string | null }[] }

const miles = (a: Pt, b: Pt) => {
  const r = (x: number) => (x * Math.PI) / 180, dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
};
export const inLondon = (p: Pt) => p.lat > 51.28 && p.lat < 51.70 && p.lng > -0.52 && p.lng < 0.34;

const cache = new Map<string, { at: number; v: unknown }>();
async function cached<T>(key: string, ms: number, f: () => Promise<T>): Promise<T> {
  const c = cache.get(key);
  if (c && Date.now() - c.at < ms) return c.v as T;
  const v = await f();
  cache.set(key, { at: Date.now(), v });
  return v;
}
const get = async (url: string) => { const r = await fetch(url, { signal: AbortSignal.timeout(12000) }); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };

// ---------- London roads: TfL ----------
// deno-lint-ignore no-explicit-any
async function tflAll(): Promise<any[]> {
  return await cached("tfl", 5 * 60000, async () => {
    const k = env("TFL_APP_KEY");
    const j = await get(`https://api.tfl.gov.uk/Road/all/Disruption?stripContent=true${k ? `&app_key=${encodeURIComponent(k)}` : ""}`);
    return Array.isArray(j) ? j : [];
  });
}
/** Every live TfL road problem in London, for the driver app's heat map (TaxiCode look). Points only, no limit on
 *  distance; minimal ones and ones planned for later are left out. */
export async function londonHeat(): Promise<{ lat: number; lng: number; title: string; road: string | null; severity: string | null; detail: string | null }[]> {
  const now = Date.now(), out = [];
  for (const d of await tflAll().catch(() => [])) {
    if (!d?.id || d.severity === "Minimal") continue;
    const m = String(d.point ?? "").match(/^\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]$/);
    if (!m) continue;
    if (d.startDateTime && Date.parse(d.startDateTime) > now) continue;
    out.push({ lat: Number(m[2]), lng: Number(m[1]), title: [d.category, d.subCategory].filter(Boolean).join(": ") || "Road disruption",
      road: typeof d.location === "string" ? d.location.replace(/^\[[^\]]*\]\s*/, "").trim() || null : null, severity: d.severity ?? null,
      detail: String(d.currentUpdate || d.comments || "").replace(/\s+/g, " ").trim().slice(0, 200) || null });
  }
  return out.slice(0, 400);
}

async function londonRoads(at: Pt, radius: number): Promise<NewsItem[]> {
  const now = Date.now(), out: NewsItem[] = [];
  for (const d of await tflAll()) {
    if (!d?.id || d.severity === "Minimal") continue;
    const m = String(d.point ?? "").match(/^\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]$/);
    if (!m) continue;
    const p = { lat: Number(m[2]), lng: Number(m[1]) }, mi = miles(at, p);
    if (mi > radius) continue;
    const starts = d.startDateTime ? Date.parse(d.startDateTime) : 0;
    const planned = d.status === "Scheduled" || starts > now;
    if (planned && starts > now + 12 * 3600000) continue;   // later than today: not news yet
    out.push({ id: `tfl:${d.id}`, kind: planned ? "planned" : "road", title: [d.category, d.subCategory].filter(Boolean).join(": ") || "Road disruption",
      detail: String(d.currentUpdate || d.comments || "").replace(/\s+/g, " ").trim().slice(0, 300) || null,
      road: typeof d.location === "string" ? d.location.replace(/^\[[^\]]*\]\s*/, "").trim() || null : null,
      lat: p.lat, lng: p.lng, miles: mi, severity: d.severity ?? null, ends_at: d.endDateTime ?? null, source: "TfL" });
  }
  const rank = (s: string | null) => s === "Severe" ? 0 : s === "Serious" ? 1 : s === "Moderate" ? 2 : 3;
  return out.sort((a, b) => rank(a.severity) - rank(b.severity) || (a.miles ?? 0) - (b.miles ?? 0)).slice(0, 12);
}

// ---------- roads outside London: TomTom ----------
async function tomtomRoads(at: Pt, radius: number): Promise<NewsItem[]> {
  const key = tomtomKey();
  if (!key) return [];
  const t = 1 / 69 * radius, tl = t / Math.cos(at.lat * Math.PI / 180);
  const box = [at.lng - tl, at.lat - t, at.lng + tl, at.lat + t].map((x) => x.toFixed(4)).join(",");
  const tile = `${at.lat.toFixed(1)},${at.lng.toFixed(1)}`;
  return await cached(`tt:${tile}`, 5 * 60000, async () => {
    const fields = "{incidents{type,geometry{type,coordinates},properties{iconCategory,magnitudeOfDelay,events{description},from,to,delay,roadNumbers,endTime}}}";
    const j = await get(`https://api.tomtom.com/traffic/services/5/incidentDetails?bbox=${box}&fields=${encodeURIComponent(fields)}&language=en-GB&timeValidityFilter=present&key=${key}`);
    const out: NewsItem[] = [];
    // deno-lint-ignore no-explicit-any
    for (const i of (j.incidents ?? []) as any[]) {
      const p = i.properties ?? {}, c = i.geometry?.coordinates, first = Array.isArray(c?.[0]) ? c[0] : c;
      if (!Array.isArray(first) || (p.magnitudeOfDelay ?? 0) < 2) continue;   // only moderate and worse
      const pt = { lat: Number(first[1]), lng: Number(first[0]) }, mi = miles(at, pt);
      if (mi > radius) continue;
      const road = [(p.roadNumbers ?? []).join("/"), p.from && p.to ? `${p.from} to ${p.to}` : p.from].filter(Boolean).join(" ") || null;
      out.push({ id: `tt:${road}:${p.events?.[0]?.description}`, kind: "road", title: p.events?.[0]?.description ?? "Traffic problem",
        detail: p.delay ? `About ${Math.round(p.delay / 60)} min delay` : null, road, lat: pt.lat, lng: pt.lng, miles: mi,
        severity: p.magnitudeOfDelay >= 4 ? "Serious" : p.magnitudeOfDelay === 3 ? "Serious" : "Moderate", ends_at: p.endTime ?? null, source: "TomTom" });
    }
    return out.sort((a, b) => (a.miles ?? 0) - (b.miles ?? 0)).slice(0, 12);
  });
}

// ---------- events finishing nearby: Skiddle ----------
async function events(at: Pt, radius: number): Promise<NewsItem[]> {
  const key = env("SKIDDLE_API_KEY");
  if (!key) return [];
  const tile = `${at.lat.toFixed(1)},${at.lng.toFixed(1)}`;
  return await cached(`sk:${tile}`, 15 * 60000, async () => {
    const now = new Date(), d = (x: Date) => x.toISOString().slice(0, 10);
    const j = await get(`https://www.skiddle.com/api/v1/events/search/?api_key=${key}&latitude=${at.lat}&longitude=${at.lng}&radius=${radius}&minDate=${d(now)}&maxDate=${d(new Date(now.getTime() + 86400000))}&order=date&limit=40`);
    const out: NewsItem[] = [];
    // deno-lint-ignore no-explicit-any
    for (const e of (j?.results ?? []) as any[]) {
      const start = e.startdate ? Date.parse(e.startdate) : NaN;
      let end = e.enddate ? Date.parse(e.enddate) : NaN;
      if (!Number.isFinite(end) || end <= start || end - start > 12 * 3600000) end = Number.isFinite(start) ? start + 3 * 3600000 : NaN;   // no end time: about 3 hours
      if (!Number.isFinite(end) || end < now.getTime() || end > now.getTime() + 8 * 3600000) continue;
      const pt = { lat: Number(e.venue?.latitude), lng: Number(e.venue?.longitude) };
      const ok = Number.isFinite(pt.lat) && Number.isFinite(pt.lng);
      out.push({ id: `sk:${e.id}`, kind: "event", title: String(e.eventname || "Event"), detail: null, road: e.venue?.name ?? null,
        lat: ok ? pt.lat : null, lng: ok ? pt.lng : null, miles: ok ? miles(at, pt) : null, severity: null, ends_at: new Date(end).toISOString(), source: "Skiddle" });
    }
    return out.sort((a, b) => Date.parse(a.ends_at!) - Date.parse(b.ends_at!)).slice(0, 10);
  });
}

// ---------- trains due at the station you're at ----------
const hhmm = (s: string) => /^\d\d:\d\d$/.test(s ?? "") ? s : null;
const lateBy = (sta: string, eta: string) => {
  const a = hhmm(sta), b = hhmm(eta);
  if (!a || !b) return eta === "Delayed" ? 99 : null;
  let d = (+b.slice(0, 2) * 60 + +b.slice(3)) - (+a.slice(0, 2) * 60 + +a.slice(3));
  if (d < -720) d += 1440;
  return d;
};
export async function trainsAt(at: Pt, within = 0.5): Promise<TrainBoard | null> {
  const st = STATIONS.map(([crs, name, lat, lng]) => ({ crs, name, mi: miles(at, { lat, lng }) })).filter((s) => s.mi <= within).sort((a, b) => a.mi - b.mi)[0];
  if (!st) return null;
  return await cached(`rail:${st.crs}`, 2 * 60000, async () => {
    const j = await get(`https://national-rail-api.davwheat.dev/arrivals/${st.crs}?numServices=15&timeWindow=30`);
    const due: TrainBoard["due"] = [];
    // deno-lint-ignore no-explicit-any
    for (const s of (j?.trainServices ?? []) as any[]) {
      if (s.isCancelled || s.eta === "Cancelled") continue;
      const from = (s.origin ?? []).map((o: { locationName?: string }) => o.locationName).filter(Boolean).join(" and ");
      due.push({ at: hhmm(s.eta) ?? s.sta, from: from || "somewhere", late: lateBy(s.sta, s.eta), platform: s.platform ?? null });
    }
    return { crs: st.crs, name: st.name, miles: st.mi, due };
  });
}

/** Everything near the driver. Each source fails on its own without taking the others down. */
export async function newsNear(at: Pt) {
  const london = inLondon(at);
  const safe = <T>(p: Promise<T>, empty: T) => p.catch((e) => { console.warn("news source failed", String(e)); return empty; });
  const [roads, evs, train] = await Promise.all([
    safe(london ? londonRoads(at, 3) : tomtomRoads(at, 10), [] as NewsItem[]),
    safe(events(at, london ? 3 : 10), [] as NewsItem[]),
    safe(trainsAt(at), null),
  ]);
  return { london, roads, events: evs, train, sources: { tomtom: !!tomtomKey(), skiddle: !!env("SKIDDLE_API_KEY") } };
}

// ---------- busy-area heads-ups (071): where passengers are about to want cabs ----------
// The driver app asks every 10 minutes or so while the driver is ON, and alerts once for each new item.
//   Events finishing in the next hour within 3 miles (Skiddle, needs SKIDDLE_API_KEY).
//   In London, Tube, Elizabeth line, Overground and DLR lines that are suspended or badly delayed (TfL, no key).
//   Trains cancelled or 15+ minutes late arriving at the nearest station within 1.5 miles (National Rail proxy, no key).
export interface BusyItem { id: string; kind: "event" | "line" | "station"; title: string; detail: string; lat: number | null; lng: number | null; miles: number | null; at: string | null }
const BAD_LINE = new Set([1, 2, 3, 5, 6]);   // closed, suspended, part suspended, part closure, severe delays
async function tflLines(): Promise<BusyItem[]> {
  return await cached("tfl-lines", 5 * 60000, async () => {
    const k = env("TFL_APP_KEY");
    const j = await get(`https://api.tfl.gov.uk/Line/Mode/tube,elizabeth-line,overground,dlr/Status${k ? `?app_key=${encodeURIComponent(k)}` : ""}`);
    const out: BusyItem[] = [];
    // deno-lint-ignore no-explicit-any
    for (const l of (Array.isArray(j) ? j : []) as any[]) {
      const s = (l.lineStatuses ?? []).find((x: { statusSeverity?: number }) => BAD_LINE.has(Number(x.statusSeverity)));
      if (!s) continue;
      out.push({ id: `line:${l.id}:${s.statusSeverity}:${londonDayKey()}`, kind: "line", title: `${l.name}${/line$/i.test(l.name) ? "" : " line"}: ${String(s.statusSeverityDescription ?? "disrupted").toLowerCase()}`,
        detail: String(s.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "Expect people looking for cabs at its stations.", lat: null, lng: null, miles: null, at: null });
    }
    return out;
  });
}
const londonDayKey = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
async function stationTrouble(at: Pt): Promise<BusyItem[]> {
  const st = STATIONS.map(([crs, name, lat, lng]) => ({ crs, name, lat, lng, mi: miles(at, { lat, lng }) })).filter((s) => s.mi <= 1.5).sort((a, b) => a.mi - b.mi)[0];
  if (!st) return [];
  return await cached(`trouble:${st.crs}`, 5 * 60000, async () => {
    const j = await get(`https://national-rail-api.davwheat.dev/arrivals/${st.crs}?numServices=20&timeWindow=60`);
    // deno-lint-ignore no-explicit-any
    const svcs = (j?.trainServices ?? []) as any[];
    const cancelled = svcs.filter((s) => s.isCancelled || s.eta === "Cancelled").length;
    const late = svcs.filter((s) => !(s.isCancelled || s.eta === "Cancelled") && (lateBy(s.sta, s.eta) ?? 0) >= 15).length;
    if (svcs.length < 3 || (cancelled + late < 3 && (cancelled + late) / svcs.length < 0.3)) return [];
    const hour = new Date().toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit" });
    return [{ id: `station:${st.crs}:${londonDayKey()}:${hour}`, kind: "station" as const, title: `Trains disrupted at ${st.name}`,
      detail: [cancelled ? `${cancelled} cancelled` : "", late ? `${late} running 15+ min late` : ""].filter(Boolean).join(", ") + " in the next hour. Passengers may want cabs.",
      lat: st.lat, lng: st.lng, miles: Math.round(st.mi * 10) / 10, at: null }];
  });
}
export async function busyNear(at: Pt) {
  const london = inLondon(at);
  const safe = <T>(p: Promise<T>, empty: T) => p.catch((e) => { console.warn("busy source failed", String(e)); return empty; });
  const [evs, lines, station] = await Promise.all([
    safe(events(at, london ? 3 : 10), [] as NewsItem[]),
    london ? safe(tflLines(), [] as BusyItem[]) : Promise.resolve([] as BusyItem[]),
    safe(stationTrouble(at), [] as BusyItem[]),
  ]);
  const soon = evs.filter((e) => e.ends_at && Date.parse(e.ends_at) - Date.now() <= 60 * 60000 && (e.miles == null || e.miles <= 3))
    .map((e): BusyItem => ({ id: e.id, kind: "event", title: `${e.title} finishes about ${new Date(e.ends_at!).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" })}`,
      detail: [e.road, e.miles != null ? `${e.miles.toFixed(1)} miles away` : ""].filter(Boolean).join(" · "), lat: e.lat, lng: e.lng, miles: e.miles, at: e.ends_at }));
  return { items: [...soon, ...station, ...lines].slice(0, 12), sources: { skiddle: !!env("SKIDDLE_API_KEY") } };
}

// ---------- busy-area heat map (074): where passengers are likely to want a cab in the next hour ----------
// Only real, live sources, each weighted 1-10 at a point:
//   Trains arriving in the next 30 minutes at London's main termini and the stations near the driver (more trains,
//   and cancelled or late ones, mean more people coming out wanting a cab). National Rail proxy, no key.
//   Tube, Elizabeth line, Overground and DLR stations on lines that are suspended or badly delayed (TfL, no key).
//   Events finishing in the next two hours (Skiddle, needs SKIDDLE_API_KEY).
// The driver function adds how many other cabs are near each spot (numbers only) and sorts by "worth going to".
export interface DemandSpot { id: string; kind: "station" | "tube" | "event"; title: string; detail: string; lat: number; lng: number; weight: number; miles: number }
const TERMINI = ["KGX", "STP", "EUS", "PAD", "LST", "VIC", "WAT", "LBG", "CHX", "CST", "MYB", "FST", "BFR", "SRA", "CLJ"];
async function arrivalsAt(crs: string) {
  return await cached(`arr30:${crs}`, 5 * 60000, async () => {
    const j = await get(`https://national-rail-api.davwheat.dev/arrivals/${crs}?numServices=40&timeWindow=30`);
    // deno-lint-ignore no-explicit-any
    const svcs = (j?.trainServices ?? []) as any[];
    const cancelled = svcs.filter((s) => s.isCancelled || s.eta === "Cancelled").length;
    const late = svcs.filter((s) => !(s.isCancelled || s.eta === "Cancelled") && (lateBy(s.sta, s.eta) ?? 0) >= 10).length;
    return { due: svcs.length - cancelled, cancelled, late };
  });
}
/** How busy a station will be from its next 30 minutes of arrivals (exported for the tests). */
export function stationWeight(a: { due: number; cancelled: number; late: number }) {
  return Math.min(10, Math.round((a.due * 0.4 + (a.cancelled + a.late) * 1.2) * 10) / 10);
}
async function badLineStops(): Promise<{ id: string; name: string; lat: number; lng: number; line: string; weight: number }[]> {
  const k = env("TFL_APP_KEY"), q = k ? `?app_key=${encodeURIComponent(k)}` : "";
  const lines = await cached("tfl-lines-raw", 5 * 60000, async () => {
    const j = await get(`https://api.tfl.gov.uk/Line/Mode/tube,elizabeth-line,overground,dlr/Status${q}`);
    // deno-lint-ignore no-explicit-any
    return ((Array.isArray(j) ? j : []) as any[]).map((l) => {
      const s = (l.lineStatuses ?? []).find((x: { statusSeverity?: number }) => BAD_LINE.has(Number(x.statusSeverity)));
      return s ? { id: String(l.id), name: String(l.name), sev: Number(s.statusSeverity), status: String(s.statusSeverityDescription ?? "disrupted").toLowerCase() } : null;
    }).filter(Boolean) as { id: string; name: string; sev: number; status: string }[];
  });
  const out = [];
  for (const l of lines.slice(0, 8)) {
    const stops = await cached(`tfl-stops:${l.id}`, 12 * 3600000, async () => {
      const j = await get(`https://api.tfl.gov.uk/Line/${encodeURIComponent(l.id)}/StopPoints${q}`);
      // deno-lint-ignore no-explicit-any
      return ((Array.isArray(j) ? j : []) as any[]).filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon))
        .map((s) => ({ id: String(s.stationNaptan || s.naptanId || s.id), name: String(s.commonName ?? "").replace(/ (Underground|DLR|Rail) Station$/i, "").replace(/ Station$/i, ""), lat: Number(s.lat), lng: Number(s.lon) }));
    }).catch(() => []);
    const line = `${l.name}${/line$/i.test(l.name) ? "" : " line"} ${l.status}`;
    for (const s of stops) out.push({ ...s, line, weight: l.sev === 6 ? 2 : 3 });
  }
  return out;
}
// What each source had to say, so the app can tell "nothing is busy" from "couldn't find out".
export interface DemandSources { skiddle: boolean; rail: { asked: number; failed: number; due: number }; tube: boolean | null }
export async function demandNear(at: Pt): Promise<{ london: boolean; spots: DemandSpot[]; sources: DemandSources }> {
  const london = inLondon(at);
  const safe = <T>(p: Promise<T>, empty: T) => p.catch((e) => { console.warn("demand source failed", String(e)); return empty; });
  const near = STATIONS.map(([crs, name, lat, lng]) => ({ crs, name, lat, lng, mi: miles(at, { lat, lng }) }));
  const pick = new Map<string, typeof near[number]>();
  if (london) for (const s of near) if (TERMINI.includes(s.crs)) pick.set(s.crs, s);
  near.filter((s) => s.mi <= (london ? 3 : 6) && !pick.has(s.crs)).sort((a, b) => a.mi - b.mi).slice(0, london ? 3 : 5).forEach((s) => pick.set(s.crs, s));
  const [rail, tube, evs] = await Promise.all([
    Promise.all([...pick.values()].map(async (s) => ({ s, a: await safe(arrivalsAt(s.crs), null) }))),
    london ? safe(badLineStops(), null) : Promise.resolve(null),
    safe(events(at, london ? 3 : 10), [] as NewsItem[]),
  ]);
  const spots: DemandSpot[] = [];
  for (const { s, a } of rail) {
    if (!a) continue;
    const w = stationWeight(a);
    if (w < 1) continue;
    spots.push({ id: `rail:${s.crs}`, kind: "station", title: s.name.replace(/^London /, ""), lat: s.lat, lng: s.lng, weight: w, miles: s.mi,
      detail: [`${a.due} train${a.due === 1 ? "" : "s"} arriving in 30 min`, a.cancelled ? `${a.cancelled} cancelled` : "", a.late ? `${a.late} running late` : ""].filter(Boolean).join(" · ") });
  }
  const byStop = new Map<string, DemandSpot>();
  for (const t of tube ?? []) {
    const mi = miles(at, t);
    if (mi > 6) continue;
    const had = byStop.get(t.id);
    if (had) { had.weight = Math.min(10, had.weight + t.weight); had.detail += ` · ${t.line}`; continue; }
    byStop.set(t.id, { id: `tube:${t.id}`, kind: "tube", title: t.name, detail: t.line, lat: t.lat, lng: t.lng, weight: t.weight, miles: mi });
  }
  spots.push(...[...byStop.values()].sort((a, b) => a.miles - b.miles).slice(0, 120));
  const now = Date.now();
  for (const e of evs) {
    if (e.lat == null || e.lng == null || !e.ends_at) continue;
    const left = Date.parse(e.ends_at) - now;
    if (left < -15 * 60000 || left > 2 * 3600000) continue;
    spots.push({ id: e.id, kind: "event", title: e.road || e.title, lat: e.lat, lng: e.lng, weight: left <= 45 * 60000 ? 6 : 3, miles: e.miles ?? miles(at, { lat: e.lat, lng: e.lng }),
      detail: `${e.title} finishes about ${new Date(e.ends_at).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" })}` });
  }
  return { london, spots, sources: { skiddle: !!env("SKIDDLE_API_KEY"), tube: london ? tube !== null : null,
    rail: { asked: rail.length, failed: rail.filter((r) => !r.a).length, due: rail.reduce((n, r) => n + (r.a?.due ?? 0), 0) } } };
}
/** Worth going to: busier is better, other cabs already there and distance count against it (exported for the tests). */
export function spotScore(s: { weight: number; miles: number }, cabs: number) {
  return Math.round((s.weight / (1 + cabs * 0.7)) / (1 + s.miles / 4) * 100) / 100;
}
