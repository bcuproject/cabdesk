// The way from here to there. In the live traffic when the office's server can get it (TomTom, _shared/traffic.ts), otherwise from the free
// route server, which knows the roads but not the traffic. Both answer in the same shape; one with traffic also has live: true.
import { routeProgress } from "./driver-nav.js";
const OSRM = "https://router.project-osrm.org/route/v1/driving/";
const OFF = 10 * 60000;   // no live traffic just now (no key, or the month's allowance is used up): the server isn't asked again for this long
const soon = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("too slow")), ms))]);

/** ask(action, body): CabDesk's server. */
export function makeRoad(ask) {
  let off = 0;
  /** points: [longitude, latitude]. heading: which way the cab faces, in degrees. Null if there's no traffic to be had. */
  async function live(points, { turns = false, heading = null } = {}) {
    if (Date.now() < off) return null;
    try {
      const { route } = await soon(ask("route", { points, turns, heading }), 6000);
      if (route) return { ...route, live: true };
      off = Date.now() + OFF;
    } catch {}
    return null;
  }
  async function free(points, { turns = false } = {}) {
    const r = await fetch(`${OSRM}${points.map((p) => `${p[0]},${p[1]}`).join(";")}?overview=${turns ? "full&geometries=geojson&steps=true" : "false"}`, { signal: AbortSignal.timeout(turns ? 15000 : 6000) });
    return (await r.json()).routes?.[0] ?? null;
  }
  return { live, find: async (points, o) => await live(points, o) ?? await free(points, o) };
}

/** The slow stretches of a route, for the map. */
export const jamShapes = (coords, jams) => ({ type: "FeatureCollection", features: (jams ?? []).map((j) => ({ type: "Feature", properties: { bad: j.bad ? 1 : 0 }, geometry: { type: "LineString", coordinates: coords.slice(j.from, j.to + 1) } }))
  .filter((f) => f.geometry.coordinates.length > 1) });
/** Seconds of hold-ups still ahead, from a point of the route's line on. */
export const delayAhead = (jams, at) => (jams ?? []).reduce((n, j) => n + (j.to > at ? j.secs : 0), 0);
/** Does the new route leave the old one's road anywhere? */
export function differs(was, now, metres = 80) {
  const gap = Math.max(1, Math.floor(now.length / 60));
  return now.some(([lng, lat], i) => i % gap === 0 && routeProgress(was, lat, lng).offRoute > metres);
}
