// Where a driver with an SOS is (044). The position keeps the time the phone got it: an old one must never look new.
export interface Place { lat: number; lng: number; seen_at: string }
type Open = { lat: number | null; lng: number | null; seen_at: string | null };

/** The position an app sends with an SOS: {lat, lng, ago}, ago being its age in seconds. Null when there isn't one to use.
 *  Apps opened before "ago" existed can send the same old position again and again, so the same spot isn't taken as news. */
export function sosPlace(p: Record<string, unknown>, open?: Open | null, now = Date.now()): Place | null {
  if (p.lat == null || p.lng == null) return null;
  const lat = Number(p.lat), lng = Number(p.lng), ago = typeof p.ago === "number" && p.ago >= 0 && p.ago < 1e8 ? p.ago : null;
  if (!(lat > 49 && lat < 61 && lng > -9 && lng < 3)) return null;
  const at = now - (ago ?? 0) * 1000, had = open?.lat != null;
  const near = (a: number | null, b: number) => a != null && Math.abs(a - b) < 1e-9;   // the database gives back 15 digits, a phone sends up to 17
  if (had && ago == null && near(open!.lat, lat) && near(open!.lng, lng)) return null;
  if (had && open!.seen_at && at <= Date.parse(open!.seen_at)) return null;   // the office already has a newer one
  return { lat, lng, seen_at: new Date(at).toISOString() };
}
