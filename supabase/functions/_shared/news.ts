// Road, event and train news for the driver app (ideas from BCU Radio), near where the driver is.
//   London: TfL road disruptions (works without a key; TFL_APP_KEY raises TfL's limit).
//   Outside London: TomTom traffic incidents (needs TOMTOM_API_KEY, otherwise nothing).
//   Anywhere: today's events from Ticketmaster (needs TICKETMASTER_API_KEY) and Skiddle (needs SKIDDLE_API_KEY), otherwise nothing.
//   Trains: arrivals at the nearest station within half a mile (rail.ts: needs RAIL_API_KEY).
// Keys are set in Supabase > Edge Functions > Secrets. Everything is cached for a few minutes so drivers tapping
// the button don't hit the sources each time. Nothing here is per-firm: it's public road and rail information.
import { STATIONS } from "./stations.ts";
import { tomtomKey } from "./traffic.ts";
import { arrivals, lateBy, hhmm } from "./rail.ts";
import { type Disruption, type Happening, merge, skiddleEvents, ticketmasterEvents, ticketmasterUrl, tflItem } from "./roads_events.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
type Pt = { lat: number; lng: number };
export interface NewsItem { id: string; kind: "road" | "planned" | "event" | "train"; title: string; detail: string | null; road: string | null;
  lat: number | null; lng: number | null; miles: number | null; severity: string | null; starts_at?: string | null; ends_at: string | null; source: string;
  closed?: boolean; big?: boolean; about?: boolean }   // closed: no way through. big: a large venue. about: its finish time is our guess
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
async function tflAll(): Promise<Disruption[]> {
  return await cached("tfl", 5 * 60000, async () => {
    const k = env("TFL_APP_KEY");
    const j = await get(`https://api.tfl.gov.uk/Road/all/Disruption?stripContent=true${k ? `&app_key=${encodeURIComponent(k)}` : ""}`);
    return Array.isArray(j) ? j : [];
  });
}
const SOON = 12 * 3600000;   // planned ones are news when they start within this
/** Every TfL road problem in London, for the driver app's map: the live ones, and closures starting in the next 12 hours on their own in
 *  `planned`. Points only, no limit on distance. Minimal ones are left out unless the road is closed. */
export async function londonHeat() {
  const all = (await tflAll().catch(() => [])).flatMap((d) => tflItem(d, Date.now()) ?? []);
  const point = ({ lat, lng, title, road, severity, detail, closed, starts_at, ends_at }: typeof all[number]) => ({ lat, lng, title, road, severity, detail, closed, starts_at, ends_at });
  return { points: all.filter((x) => x.state === "live").sort((a, b) => +b.closed - +a.closed).slice(0, 400).map(point),
    planned: all.filter((x) => x.state === "planned" && x.closed && Date.parse(x.starts_at!) - Date.now() < SOON).slice(0, 100).map(point) };
}

const rank = (x: NewsItem) => (x.kind === "planned" ? 10 : 0) + (x.closed ? 0 : x.severity === "Severe" ? 1 : x.severity === "Serious" ? 2 : x.severity === "Moderate" ? 3 : 4);
async function londonRoads(at: Pt, radius: number): Promise<NewsItem[]> {
  const out: NewsItem[] = [];
  for (const d of await tflAll()) {
    const x = tflItem(d, Date.now());
    if (!x) continue;
    const mi = miles(at, x);
    if (mi > radius || (x.state === "planned" && Date.parse(x.starts_at!) - Date.now() > SOON)) continue;
    const { state, event: _, ...rest } = x;
    out.push({ ...rest, kind: state === "planned" ? "planned" : "road", miles: mi, source: "TfL" });
  }
  // the live ones first, closed roads at the top; some planned ones are always kept
  const sorted = out.sort((a, b) => rank(a) - rank(b) || (a.miles ?? 0) - (b.miles ?? 0));
  return [...sorted.filter((x) => x.kind === "road").slice(0, 12), ...sorted.filter((x) => x.kind === "planned").slice(0, 6)];
}
/** Events TfL says are on the roads today, anywhere in London: marches, runs, matches. */
async function londonRoadEvents(at: Pt): Promise<NewsItem[]> {
  return (await tflAll()).flatMap((d) => {
    const x = tflItem(d, Date.now());
    if (!x?.event || (x.state === "planned" && Date.parse(x.starts_at!) - Date.now() > SOON)) return [];
    const { state, event: _, ...rest } = x;
    return [{ ...rest, kind: state === "planned" ? "planned" as const : "road" as const, miles: miles(at, x), source: "TfL" }];
  }).sort((a, b) => a.miles - b.miles).slice(0, 8);
}

// ---------- roads outside London: TomTom ----------
async function tomtomRoads(at: Pt, radius: number): Promise<NewsItem[]> {
  const key = tomtomKey();
  if (!key) return [];
  const t = 1 / 69 * radius, tl = t / Math.cos(at.lat * Math.PI / 180);
  const box = [at.lng - tl, at.lat - t, at.lng + tl, at.lat + t].map((x) => x.toFixed(4)).join(",");
  const tile = `${at.lat.toFixed(1)},${at.lng.toFixed(1)}`;
  const near = await cached(`tt:${tile}`, 5 * 60000, async () => {
    const fields = "{incidents{type,geometry{type,coordinates},properties{iconCategory,magnitudeOfDelay,events{description},from,to,delay,roadNumbers,endTime}}}";
    const j = await get(`https://api.tomtom.com/traffic/services/5/incidentDetails?bbox=${box}&fields=${encodeURIComponent(fields)}&language=en-GB&timeValidityFilter=present&key=${key}`);
    const out: NewsItem[] = [];
    // deno-lint-ignore no-explicit-any
    for (const i of (j.incidents ?? []) as any[]) {
      const p = i.properties ?? {}, c = i.geometry?.coordinates, first = Array.isArray(c?.[0]) ? c[0] : c;
      const shut = p.iconCategory === 8;   // TomTom's number for a closed road
      if (!Array.isArray(first) || (!shut && (p.magnitudeOfDelay ?? 0) < 2)) continue;   // only moderate and worse
      const pt = { lat: Number(first[1]), lng: Number(first[0]) };
      const road = [(p.roadNumbers ?? []).join("/"), p.from && p.to ? `${p.from} to ${p.to}` : p.from].filter(Boolean).join(" ") || null;
      out.push({ id: `tt:${road}:${p.events?.[0]?.description}`, kind: "road", title: p.events?.[0]?.description ?? "Traffic problem",
        detail: p.delay ? `About ${Math.round(p.delay / 60)} min delay` : null, road, lat: pt.lat, lng: pt.lng, miles: null, closed: shut,
        severity: p.magnitudeOfDelay >= 4 ? "Serious" : p.magnitudeOfDelay === 3 ? "Serious" : "Moderate", ends_at: p.endTime ?? null, source: "TomTom" });
    }
    return out;
  });
  // kept for everyone around here, so the distance is worked out for each driver
  return near.map((x) => ({ ...x, miles: miles(at, { lat: x.lat!, lng: x.lng! }) })).filter((x) => x.miles <= radius)
    .sort((a, b) => +!!b.closed - +!!a.closed || a.miles - b.miles).slice(0, 12);
}

// ---------- today's events: Ticketmaster and Skiddle ----------
const AROUND = 12;   // miles
/** Today's events that haven't finished, within so many miles, the first to finish at the top. */
async function events(at: Pt, radius: number): Promise<NewsItem[]> {
  const tm = env("TICKETMASTER_API_KEY"), sk = env("SKIDDLE_API_KEY"), tile = `${at.lat.toFixed(1)},${at.lng.toFixed(1)}`, d = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  // one of them failing leaves the other's; the address holds the key, so it's never logged
  const from = async (name: string, key: string, url: () => string, read: (j: unknown, now: number) => Happening[]) => !key ? [] :
    await cached(`${name}:${tile}`, 30 * 60000, async () => read(await get(url()), Date.now())).catch((e) => { console.warn(`${name} failed`, /^\d+$/.test(e?.message) ? e.message : e?.name); return [] as Happening[]; });
  const [a, b] = await Promise.all([
    from("ticketmaster", tm, () => ticketmasterUrl(tm, at, AROUND + 5, Date.now()), ticketmasterEvents),
    from("skiddle", sk, () => `https://www.skiddle.com/api/v1/events/search/?api_key=${sk}&latitude=${at.lat}&longitude=${at.lng}&radius=${AROUND + 5}&minDate=${d(Date.now())}&maxDate=${d(Date.now() + 86400000)}&order=date&limit=100`, skiddleEvents),
  ]);
  return merge(a, b, Date.now()).map((e): NewsItem => ({ id: e.id, kind: "event", title: e.title, detail: null, road: e.venue, lat: e.lat, lng: e.lng, miles: miles(at, e), severity: null,
    starts_at: e.starts_at, ends_at: e.ends_at, about: e.about, big: e.big, source: e.source })).filter((e) => e.miles! <= radius);
}
/** For the list: the big venues within 12 miles, and the rest only when they're near. */
const eventList = async (at: Pt, near: number) => {
  const all = await events(at, AROUND), big = all.filter((e) => e.big).slice(0, 12);
  return [...big, ...all.filter((e) => !e.big && e.miles! <= near).slice(0, 10)];
};

// ---------- trains due at the station you're at ----------
const stationAt = (at: Pt, within: number) => STATIONS.map(([crs, name, lat, lng]) => ({ crs, name, lat, lng, mi: miles(at, { lat, lng }) })).filter((s) => s.mi <= within).sort((a, b) => a.mi - b.mi)[0];
export async function trainsAt(at: Pt, within = 0.5): Promise<TrainBoard | null> {
  const st = stationAt(at, within);
  if (!st) return null;
  const due: TrainBoard["due"] = [];
  for (const s of await arrivals(st.crs, 30)) {
    if (s.cancelled) continue;
    due.push({ at: hhmm(s.eta) ?? s.sta, from: s.from || "somewhere", late: lateBy(s.sta, s.eta), platform: s.platform });
  }
  return { crs: st.crs, name: st.name, miles: st.mi, due: due.slice(0, 15) };
}

/** Everything near the driver. Each source fails on its own without taking the others down. */
export async function newsNear(at: Pt) {
  const london = inLondon(at);
  const safe = <T>(p: Promise<T>, empty: T) => p.catch((e) => { console.warn("news source failed", String(e)); return empty; });
  let trainsDown = false;
  const [roads, evs, roadEvents, train] = await Promise.all([
    safe(london ? londonRoads(at, 3) : tomtomRoads(at, 10), [] as NewsItem[]),
    safe(eventList(at, london ? 3 : 10), [] as NewsItem[]),
    london ? safe(londonRoadEvents(at), [] as NewsItem[]) : Promise.resolve([] as NewsItem[]),
    trainsAt(at).catch((e) => { trainsDown = true; console.warn("news source failed", String(e)); return null; }),
  ]);
  return { london, roads, events: evs, road_events: roadEvents, train,
    sources: { tomtom: !!tomtomKey(), skiddle: !!env("SKIDDLE_API_KEY"), ticketmaster: !!env("TICKETMASTER_API_KEY"), trains_down: trainsDown } };
}

// ---------- busy-area heads-ups (071): where passengers are about to want cabs ----------
// The driver app asks every 10 minutes or so while the driver is ON, and alerts once for each new item.
//   Events finishing in the next hour within 3 miles (Ticketmaster or Skiddle, with their keys).
//   In London, Tube, Elizabeth line, Overground and DLR lines that are suspended or badly delayed (TfL, no key).
//   Trains cancelled or 15+ minutes late arriving at the nearest station within 1.5 miles (National Rail, rail.ts).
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
  const st = stationAt(at, 1.5);
  if (!st) return [];
  {
    const svcs = (await arrivals(st.crs, 60)).slice(0, 20);
    const cancelled = svcs.filter((s) => s.cancelled).length, late = svcs.filter((s) => !s.cancelled && (lateBy(s.sta, s.eta) ?? 0) >= 15).length;
    if (svcs.length < 3 || (cancelled + late < 3 && (cancelled + late) / svcs.length < 0.3)) return [];
    const hour = new Date().toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit" });
    return [{ id: `station:${st.crs}:${londonDayKey()}:${hour}`, kind: "station" as const, title: `Trains disrupted at ${st.name}`,
      detail: [cancelled ? `${cancelled} cancelled` : "", late ? `${late} running 15+ min late` : ""].filter(Boolean).join(", ") + " in the next hour. Passengers may want cabs.",
      lat: st.lat, lng: st.lng, miles: Math.round(st.mi * 10) / 10, at: null }];
  }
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
  return { items: [...soon, ...station, ...lines].slice(0, 12), sources: { skiddle: !!env("SKIDDLE_API_KEY") || !!env("TICKETMASTER_API_KEY") } };
}

// ---------- busy-area heat map (074): where passengers are likely to want a cab in the next hour ----------
// Only real, live sources, each weighted 1-10 at a point:
//   Trains arriving in the next 30 minutes at London's main termini and the stations near the driver (more trains,
//   and cancelled or late ones, mean more people coming out wanting a cab). National Rail, rail.ts.
//   Tube, Elizabeth line, Overground and DLR stations on lines that are suspended or badly delayed (TfL, no key).
//   Events finishing in the next two hours (Ticketmaster or Skiddle, with their keys).
// The driver function adds how many other cabs are near each spot (numbers only) and sorts by "worth going to".
export interface DemandSpot { id: string; kind: "station" | "tube" | "event"; title: string; detail: string; lat: number; lng: number; weight: number; miles: number }
const TERMINI = ["KGX", "STP", "EUS", "PAD", "LST", "VIC", "WAT", "LBG", "CHX", "CST", "MYB", "FST", "BFR", "SRA", "CLJ"];
async function arrivalsAt(crs: string) {
  const svcs = await arrivals(crs, 30), cancelled = svcs.filter((s) => s.cancelled).length;
  return { due: svcs.length - cancelled, cancelled, late: svcs.filter((s) => !s.cancelled && (lateBy(s.sta, s.eta) ?? 0) >= 10).length };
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
  return { london, spots, sources: { skiddle: !!env("SKIDDLE_API_KEY") || !!env("TICKETMASTER_API_KEY"), tube: london ? tube !== null : null,
    rail: { asked: rail.length, failed: rail.filter((r) => !r.a).length, due: rail.reduce((n, r) => n + (r.a?.due ?? 0), 0) } } };
}
/** Worth going to: busier is better, other cabs already there and distance count against it (exported for the tests). */
export function spotScore(s: { weight: number; miles: number }, cabs: number) {
  return Math.round((s.weight / (1 + cabs * 0.7)) / (1 + s.miles / 4) * 100) / 100;
}
