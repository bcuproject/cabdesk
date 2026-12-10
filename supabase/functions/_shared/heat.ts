// The TaxiCode heat map: where the work is in London right now, from public sources only (nothing per firm).
//   Stations: how many trains arrive at each London terminus and airport station in the next 30 minutes (National
//   Rail, through the same free feed as "Trains due" in news.ts). More trains = more people off them looking for cabs.
//   Events: events finishing in the next 3 hours (Skiddle, only when SKIDDLE_API_KEY is set).
//   Roads: TfL's serious and severe road disruption across London, to plan around.
// Cached for a few minutes, so every driver opening the map doesn't hit the sources.
import { cached, eventsNear, roadsNear } from "./news.ts";

// [CRS, name shown to drivers, lat, lng] (positions from stations.ts)
const HUBS: [string, string, number, number][] = [
  ["KGX", "King's Cross", 51.5324, -0.123], ["STP", "St Pancras", 51.5327, -0.127], ["EUS", "Euston", 51.5289, -0.1342],
  ["PAD", "Paddington", 51.5171, -0.1773], ["MYB", "Marylebone", 51.5244, -0.1636], ["LST", "Liverpool Street", 51.5182, -0.0814],
  ["FST", "Fenchurch Street", 51.5113, -0.0774], ["CST", "Cannon Street", 51.5105, -0.0906], ["LBG", "London Bridge", 51.505, -0.0851],
  ["WAT", "Waterloo", 51.5028, -0.1128], ["VIC", "Victoria", 51.4947, -0.1446], ["CHX", "Charing Cross", 51.5075, -0.1237],
  ["BFR", "Blackfriars", 51.5107, -0.1036], ["SRA", "Stratford", 51.5413, -0.0035], ["HXX", "Heathrow", 51.4719, -0.4543],
  ["GTW", "Gatwick", 51.1564, -0.161],
];
const CENTRE = { lat: 51.5072, lng: -0.1276 };

export interface Hot { id: string; kind: "station" | "event"; name: string; lat: number; lng: number; score: number; detail: string; cabs?: number }

async function arrivals(crs: string): Promise<number | null> {
  return await cached(`heat:${crs}`, 4 * 60000, async () => {
    const r = await fetch(`https://national-rail-api.davwheat.dev/arrivals/${crs}?numServices=40&timeWindow=30`, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    // deno-lint-ignore no-explicit-any
    return ((j?.trainServices ?? []) as any[]).filter((s) => !s.isCancelled && s.eta !== "Cancelled").length;
  }).catch(() => null);
}

/** The heat map's spots (busiest first) and London's serious road problems. */
export async function heatMap() {
  return await cached("heat:all", 3 * 60000, async () => {
    const counts = await Promise.all(HUBS.map(([crs]) => arrivals(crs)));
    const hot: Hot[] = [];
    HUBS.forEach(([crs, name, lat, lng], i) => {
      const n = counts[i];
      if (n == null || n === 0) return;
      hot.push({ id: `st:${crs}`, kind: "station", name, lat, lng, score: n, detail: `${n} train${n === 1 ? "" : "s"} arriving in the next 30 min` });
    });
    const evs = await eventsNear(CENTRE, 12).catch(() => []);
    for (const e of evs) {
      if (e.lat == null || e.lng == null || !e.ends_at) continue;
      const mins = Math.max(0, Math.round((Date.parse(e.ends_at) - Date.now()) / 60000));
      if (mins > 180) continue;
      hot.push({ id: e.id, kind: "event", name: e.road ?? e.title, lat: e.lat, lng: e.lng, score: mins <= 60 ? 12 : 6,
        detail: `${e.title} · finishes ${mins <= 5 ? "now" : `in about ${mins} min`}` });
    }
    const roads = (await roadsNear(CENTRE, 25, 40).catch(() => [])).filter((r) => r.severity === "Serious" || r.severity === "Severe");
    return { hot: hot.sort((a, b) => b.score - a.score), roads, at: new Date().toISOString(), events_on: evs.length > 0 || !!Deno.env.get("SKIDDLE_API_KEY") };
  });
}
