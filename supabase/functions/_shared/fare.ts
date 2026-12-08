// Price for one cab from the firm's tariff (companies.settings.tariff), worked out on the server.
// The same rules as "Suggest a price" in the office (web/lib.js suggestFare), so an automatic quote and the
// office's suggestion agree: the client's own fixed price, then the firm's fixed prices (places or zones, either way
// round), otherwise start charge + rate per mile (road miles from the postcodes), at least the minimum, plus the
// night and weekend percentage (8pm to 6am London time, and all of Saturday and Sunday), the airport fee and the
// charge per stop, to the nearest 50p. With stops on the way, fixed prices don't apply.

export const TARIFF_DEFAULT = { base_pence: 400, per_mile_pence: 350, min_pence: 1500, night_pct: 20, airport_pence: 0, stop_pence: 0, fixed: [], zones: [] };
export const AIRPORTS = /heathrow|gatwick|stansted|luton|london city airport|\bLCY\b|\bLHR\b|\bLGW\b|\bSTN\b|\bLTN\b|southend airport/i;
export const POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/;

type Pt = { lat: number; lng: number };
export type Geocode = (postcode: string) => Promise<Pt | null>;
interface Fixed { a: string; b: string; pence: number }
interface Zone { name: string; places: string[] }

/** Looks a full UK postcode up on postcodes.io (free, no key). null if it isn't a real postcode. */
export const postcodesIo: Geocode = async (pc) => {
  try {
    const r = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(pc)}`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const j = await r.json();
    return j.result ? { lat: j.result.latitude, lng: j.result.longitude } : null;
  } catch { return null; }
};

export const postcodeOf = (text: string) => {
  const m = String(text ?? "").toUpperCase().match(POSTCODE);
  return m ? `${m[1]} ${m[2]}` : "";
};

/** Road miles between two points (straight line x 1.3, like the office and the matching in the database). */
export const roadMiles = (a: Pt, b: Pt) => {
  const r = (x: number) => (x * Math.PI) / 180, dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return (2 * 6371 * Math.asin(Math.sqrt(h)) * 1.3) / 1.609;
};

export function placeMatches(address: string, place: string) {
  const a = String(address ?? "").toUpperCase(), p = String(place ?? "").trim().toUpperCase();
  if (!p) return false;
  if (/^[A-Z]{1,2}[0-9][0-9A-Z]?$/.test(p)) return new RegExp(`(^|[^A-Z])${p}(?![0-9])`).test(a);
  return a.includes(p);
}
const sideMatches = (address: string, side: string, zones: Zone[]) => {
  const z = (zones ?? []).find((x) => String(x.name ?? "").trim().toLowerCase() === String(side ?? "").trim().toLowerCase());
  return z ? (z.places ?? []).some((pl) => placeMatches(address, pl)) : placeMatches(address, side);
};
export function findFixed(list: Fixed[] | null | undefined, pickup: string, dropoff: string, zones: Zone[]) {
  return (list ?? []).find((f) => f.a && f.b && Number(f.pence) > 0 &&
    ((sideMatches(pickup, f.a, zones) && sideMatches(dropoff, f.b, zones)) || (sideMatches(pickup, f.b, zones) && sideMatches(dropoff, f.a, zones))));
}

/** London hour (0-23) and whether it's a Saturday or Sunday there. */
function londonClock(at: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(at);
  const h = Number(parts.find((p) => p.type === "hour")?.value), wd = parts.find((p) => p.type === "weekday")?.value ?? "";
  return { h, weekend: wd === "Sat" || wd === "Sun" };
}

/**
 * Places are the addresses as written; each may contain a postcode (that's what the miles use).
 * Returns {pence, how, fixed} or {error}.
 */
export async function fareFor(tariff: Record<string, any> | null | undefined, pickup: string, dropoff: string, atIso: string,
  vias: string[] = [], geocode: Geocode = postcodesIo, client: { alias?: string; fixed_prices?: Fixed[] } | null = null,
): Promise<{ pence: number; how: string; fixed: boolean } | { error: string }> {
  const t = { ...TARIFF_DEFAULT, ...(tariff ?? {}) }, stops = (vias ?? []).filter((v) => String(v ?? "").trim());
  if (!stops.length) {
    const own = client && findFixed(client.fixed_prices, pickup, dropoff, t.zones);
    if (own) return { pence: Number(own.pence), how: `${client!.alias ?? "Client"}'s price: ${own.a} ↔ ${own.b}`, fixed: true };
    const fixed = findFixed(t.fixed, pickup, dropoff, t.zones);
    if (fixed) return { pence: Number(fixed.pence), how: `Fixed price: ${fixed.a} ↔ ${fixed.b}`, fixed: true };
  }
  const pcs = [pickup, ...stops, dropoff].map(postcodeOf);
  if (pcs.some((p) => !p)) return { error: "no postcode for every place" };
  const pts = await Promise.all(pcs.map(geocode));
  if (pts.some((p) => !p)) return { error: "a postcode wasn't found" };
  const miles = (pts as Pt[]).slice(1).reduce((n, p, i) => n + roadMiles((pts as Pt[])[i], p), 0);
  const { h, weekend } = londonClock(new Date(atIso));
  let p = Math.max(Number(t.min_pence), Number(t.base_pence) + Math.round(miles * Number(t.per_mile_pence)));
  const unsocial = h >= 20 || h < 6 || weekend;
  if (unsocial && t.night_pct) p = Math.round(p * (1 + Number(t.night_pct) / 100));
  const stopFee = Number(t.stop_pence) > 0 ? stops.length * Number(t.stop_pence) : 0;
  p += stopFee;
  const airport = Number(t.airport_pence) > 0 && [pickup, ...stops, dropoff].some((x) => AIRPORTS.test(x));
  if (airport) p += Number(t.airport_pence);
  p = Math.round(p / 50) * 50;
  const via = stops.length ? ` via ${stops.length} stop${stops.length === 1 ? "" : "s"}${stopFee ? " (stop charge added)" : ""}` : "";
  return { pence: p, how: `About ${miles.toFixed(1)} miles${via}${unsocial && t.night_pct ? `, +${t.night_pct}% nights/weekends` : ""}${airport ? ", airport fee" : ""}`, fixed: false };
}
