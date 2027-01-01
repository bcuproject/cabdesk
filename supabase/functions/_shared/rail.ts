// Trains arriving at a station, for the driver app (news.ts).
//   With RAIL_API_KEY: National Rail's own live arrivals, from the Rail Data Marketplace (raildata.org.uk, free: subscribe to "Live Arrival Board"
//   and copy its Consumer key). RAIL_API_URL is only needed if the address on that product's Specification page is different.
//   Without it: the free stand-in the app began with, which needs no key but has answered "500" since at least 26 December 2026.
// When the stand-in fails, or the key is refused or asked too often, it's left alone for 5 minutes.
const OFFICIAL = "https://api1.raildata.org.uk/1010-live-arrival-board-arr1_1/LDBWS/api/20220120/GetArrivalBoard";
const FREE = "https://national-rail-api.davwheat.dev/arrivals";
const KEEP = 3 * 60000, REST = 5 * 60000;

export interface Arrival { sta: string; eta: string; from: string; platform: string | null; cancelled: boolean }
export const hhmm = (s: string) => /^\d\d:\d\d$/.test(s ?? "") ? s : null;
/** Minutes late; 99 when it's only known to be delayed. */
export const lateBy = (sta: string, eta: string) => {
  const a = hhmm(sta), b = hhmm(eta);
  if (!a || !b) return eta === "Delayed" ? 99 : null;
  let d = (+b.slice(0, 2) * 60 + +b.slice(3)) - (+a.slice(0, 2) * 60 + +a.slice(3));
  if (d < -720) d += 1440;
  return d;
};

// deno-lint-ignore no-explicit-any
type Any = any;
/** Both sources answer in National Rail's own words. */
export function readArrivals(j: Any): Arrival[] {
  const b = j?.GetStationBoardResult ?? j, list = b?.trainServices?.service ?? b?.trainServices ?? [];
  if (!b || typeof b !== "object" || !Array.isArray(list)) throw new Error("not a board");
  return list.filter((s: Any) => hhmm(s?.sta)).map((s: Any) => ({ sta: s.sta, eta: String(s.eta ?? ""), platform: s.platform ?? null, cancelled: s.isCancelled === true || s.eta === "Cancelled",
    from: (s.origin?.location ?? s.origin ?? []).map((o: Any) => o?.locationName).filter(Boolean).join(" and ") }));
}

const kept = new Map<string, { at: number; v: Promise<Arrival[]> }>();
let restUntil = 0;
export const startAgain = () => { kept.clear(); restUntil = 0; };   // for the tests

/** What's due in the next so many minutes. Throws when nobody can say. */
export function arrivals(crs: string, mins: 30 | 60): Promise<Arrival[]> {
  const id = `${crs}:${mins}`, had = kept.get(id);
  if (had && Date.now() - had.at < KEEP) return had.v;
  if (Date.now() < restUntil) return Promise.reject(new Error("trains: resting"));
  const v = ask(crs, mins);
  kept.set(id, { at: Date.now(), v });
  v.catch(() => { kept.delete(id); });
  return v;
}
async function ask(crs: string, mins: number): Promise<Arrival[]> {
  const key = Deno.env.get("RAIL_API_KEY")?.trim();
  try {
    const r = await fetch(key ? `${(Deno.env.get("RAIL_API_URL")?.trim() || OFFICIAL).replace(/\/+$/, "")}/${crs}?numRows=40&timeWindow=${mins}` : `${FREE}/${crs}?numServices=40&timeWindow=${mins}`,
      { headers: key ? { "x-apikey": key, accept: "application/json" } : {}, signal: AbortSignal.timeout(8000) });
    if (!r.ok) { await r.body?.cancel(); throw new Error(`trains: ${r.status}`); }
    return readArrivals(await r.json());
  } catch (e) {
    if (!key || /40[13]|429/.test((e as Error).message)) restUntil = Date.now() + REST;   // with the key, a fault at one station doesn't stop the rest
    throw e;
  }
}
