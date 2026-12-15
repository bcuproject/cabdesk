// Charging points and cab shelters for the driver app's map (069). Both come from OpenStreetMap (Overpass API, no key):
//  * chargers within about 4 km of the driver: rapid ones marked (CCS / CHAdeMO, or 43 kW and up), and ones for taxis
//    (taxi=yes/designated, or "taxi" in the name or operator)
//  * the green Cabmen's Shelters: the 13 that survive, all in central London. From OpenStreetMap when it answers,
//    otherwise from the list below (the Cabmen's Shelter Fund's locations).
// Answers are kept in memory for a few hours, so a busy rank doesn't send the same question again and again.

export interface Charger { lat: number; lng: number; name: string; operator: string | null; rapid: boolean; taxi: boolean; kw: number | null; points: number | null; m: number }
export interface Shelter { lat: number; lng: number; name: string; where: string; m: number }

// Where each shelter stands (Cabmen's Shelter Fund; positions to within a few doors).
export const SHELTERS: Omit<Shelter, "m">[] = [
  { name: "Chelsea Embankment", where: "SW3, by Albert Bridge", lat: 51.48365, lng: -0.16620 },
  { name: "Embankment Place", where: "WC2, by the Playhouse Theatre", lat: 51.50700, lng: -0.12440 },
  { name: "Grosvenor Gardens", where: "SW1, west side of the north garden", lat: 51.49780, lng: -0.14610 },
  { name: "Hanover Square", where: "W1, north side of the gardens", lat: 51.51425, lng: -0.14380 },
  { name: "Kensington Park Road", where: "W11, outside 8 to 10", lat: 51.51120, lng: -0.20330 },
  { name: "Kensington Road", where: "W8, by Queen's Gate", lat: 51.50180, lng: -0.17950 },
  { name: "Pont Street", where: "SW1, by Sloane Street", lat: 51.49640, lng: -0.15950 },
  { name: "Russell Square", where: "WC1, west corner", lat: 51.52170, lng: -0.12790 },
  { name: "St George's Square", where: "Pimlico SW1, north side", lat: 51.48800, lng: -0.13560 },
  { name: "Temple Place", where: "WC2, opposite the Swissôtel Howard", lat: 51.51120, lng: -0.11380 },
  { name: "Thurloe Place", where: "SW7, by the V&A entrance", lat: 51.49610, lng: -0.17150 },
  { name: "Warwick Avenue", where: "W9, by the Tube station", lat: 51.52320, lng: -0.18380 },
  { name: "Wellington Place", where: "NW8, by Lord's", lat: 51.53080, lng: -0.17170 },
];

const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const cache = new Map<string, { at: number; v: unknown }>();
async function cached<T>(key: string, hours: number, get: () => Promise<T>): Promise<T> {
  const c = cache.get(key);
  if (c && Date.now() - c.at < hours * 3600000) return c.v as T;
  const v = await get();
  if (cache.size > 500) cache.clear();
  cache.set(key, { at: Date.now(), v });
  return v;
}
async function overpass(q: string): Promise<{ lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }[]> {
  let last: unknown;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json", "User-Agent": "TaxiDesk/1.0 (+https://cabdesk.im-tech.uk)" },
        body: "data=" + encodeURIComponent(q), signal: AbortSignal.timeout(20000) });
      const text = await r.text();
      if (!r.ok || !text.trimStart().startsWith("{")) {
        last = new Error(`Overpass ${new URL(url).host} ${r.status}: ${(text.match(/<strong[^>]*>Error<\/strong>:([\s\S]*?)<\/p>/)?.[1] ?? text.slice(0, 200)).replace(/\s+/g, " ").trim()}`);
        console.error(String(last));
        continue;
      }
      return JSON.parse(text).elements ?? [];
    } catch (e) { last = e; console.error("Overpass", new URL(url).host, String(e)); }
  }
  throw last;
}

export const metres = (a: number, b: number, c: number, d: number) => {
  const rad = (x: number) => x * Math.PI / 180, x = rad(d - b) * Math.cos(rad((a + c) / 2)), y = rad(c - a);
  return Math.round(Math.sqrt(x * x + y * y) * 6371000);
};

/** What OpenStreetMap's tags say about one charging station. Pure, for tests. */
export function chargerOf(tags: Record<string, string>) {
  const sockets = Object.entries(tags).filter(([k, v]) => /^socket:/.test(k) && !/^(no|0)$/i.test(v));
  const kws = Object.entries(tags).filter(([k]) => /(^|:)output$/.test(k)).flatMap(([, v]) => [...String(v).matchAll(/(\d+(?:\.\d+)?)\s*kw/gi)].map((m) => Number(m[1])));
  const kw = kws.length ? Math.max(...kws) : null;
  const rapid = sockets.some(([k]) => /^socket:(type2_combo|chademo|ccs|tesla_supercharger)(:|$)/.test(k)) || (kw ?? 0) >= 43;
  const words = [tags.name, tags.operator, tags.network, tags.description, tags.access].filter(Boolean).join(" ");
  const taxi = /^(yes|designated|only)$/i.test(tags.taxi ?? "") || /\btaxi/i.test(words);
  const points = Number(tags.capacity) || null;
  return { rapid, taxi, kw, points, name: tags.name || tags.operator || tags.network || "Charging point", operator: tags.operator || tags.network || null };
}

export async function nearbyPlaces(lat: number, lng: number): Promise<{ chargers: Charger[]; shelters: Shelter[]; note?: string }> {
  if (!(lat > 49 && lat < 61 && lng > -9 && lng < 3)) return { chargers: [], shelters: [], note: "Can't tell where you are yet." };
  const key = `${(Math.round(lat * 50) / 50).toFixed(2)},${(Math.round(lng * 50) / 50).toFixed(2)}`;   // about 1.5 km squares
  let note: string | undefined;
  const raw = await cached(`c:${key}`, 6, async () => {
    const [la, ln] = key.split(",").map(Number);
    return (await overpass(`[out:json][timeout:15];nwr["amenity"="charging_station"](around:4500,${la},${ln});out center tags 200;`))
      .map((e) => ({ lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon, ...chargerOf(e.tags ?? {}) }))
      .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng)) as Omit<Charger, "m">[];
  }).catch((e) => { console.error("chargers:", e); note = "Charging points couldn't load just now. Try again in a minute."; cache.delete(`c:${key}`); return [] as Omit<Charger, "m">[]; });
  const chargers = raw.map((c) => ({ ...c, m: metres(lat, lng, c.lat, c.lng) }))
    .sort((a, b) => Number(b.taxi) - Number(a.taxi) || Number(b.rapid) - Number(a.rapid) || a.m - b.m).slice(0, 60)
    .sort((a, b) => a.m - b.m);
  const shelters = (await londonShelters()).map((s) => ({ ...s, m: metres(lat, lng, s.lat, s.lng) })).sort((a, b) => a.m - b.m);
  return { chargers, shelters, ...(note ? { note } : {}) };
}

/** The shelters: OpenStreetMap's positions where it has them (matched to the list by distance), else the list. */
async function londonShelters(): Promise<Omit<Shelter, "m">[]> {
  return await cached("shelters", 24, async () => {
    const osm = await overpass(`[out:json][timeout:20];nwr["name"~"cab.{0,6}shelter",i](51.40,-0.30,51.60,0.05);out center tags;`)
      .then((list) => list.map((e) => ({ lat: e.lat ?? e.center?.lat ?? NaN, lng: e.lon ?? e.center?.lon ?? NaN })).filter((p) => Number.isFinite(p.lat)))
      .catch(() => [] as { lat: number; lng: number }[]);
    return SHELTERS.map((s) => {
      const near = osm.map((p) => ({ p, m: metres(s.lat, s.lng, p.lat, p.lng) })).sort((a, b) => a.m - b.m)[0];
      return near && near.m < 250 ? { ...s, lat: near.p.lat, lng: near.p.lng } : s;
    });
  });
}
