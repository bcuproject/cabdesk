// The way there in the traffic now, for the driver app's sat nav, job offers and fares: TomTom's Routing API.
// Answers in the shape the free route server (OSRM) uses, so the app reads both the same way, plus where the traffic is.
// The key is a Supabase secret, TOMTOM_API_KEY (or TOMTOM_KEY, General Dispatcher's name for it), and never leaves the server.
// Only positions are sent to TomTom, never who anyone is, and nothing it answers is kept here.
// No key, monthly allowance used up, TomTom slow or down: null, and the app uses the free route server as it did before.
export const tomtomKey = () => Deno.env.get("TOMTOM_API_KEY") || Deno.env.get("TOMTOM_KEY") || "";

type Spot = [number, number];   // [longitude, latitude]
export interface Step { distance: number; duration: number; name: string; at: number;   // at: which point of the route's line the turn is at
  maneuver: { type: string; modifier?: string; exit?: number; location: Spot }; intersections?: { location: Spot; lanes: { valid: boolean; indications: string[] }[] }[] }
/** A stretch of slow road: from and to are points of the route's line. bad: heavy, or closed. */
export interface Jam { from: number; to: number; secs: number; bad: boolean }
export interface Route { distance: number; duration: number; delay: number; geometry?: { type: "LineString"; coordinates: Spot[] }; legs?: { steps: Step[] }[]; jams?: Jam[] }

const TOMTOM = "https://api.tomtom.com/routing/1/calculateRoute";
const REST = 15 * 60000;                  // after TomTom says no (allowance used up, or a bad key), leave it alone this long
const MOST = 40, WINDOW = 10 * 60000;     // for one driver: far more than driving needs, so a fault in an app can't use up everyone's
let restUntil = 0;
const asked = new Map<string, number[]>();
export const startAgain = () => { restUntil = 0; asked.clear(); };   // for the tests

/** The places in a request, or null if they aren't 2 to 12 places in and around Britain. */
export function places(x: unknown): Spot[] | null {
  if (!Array.isArray(x) || x.length < 2 || x.length > 12) return null;
  const out = x.map((p) => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [NaN, NaN]) as Spot);
  return out.every(([lng, lat]) => lat > 49 && lat < 61 && lng > -9 && lng < 3) ? out : null;
}

// deno-lint-ignore no-explicit-any
type Any = any;
// TomTom's words for a turn, as OSRM's
const TURNS: Record<string, [string, string?]> = {
  DEPART: ["depart"], STRAIGHT: ["continue", "straight"], SWITCH_PARALLEL_ROAD: ["continue", "straight"], SWITCH_MAIN_ROAD: ["continue", "straight"], TAKE_FERRY: ["continue", "straight"],
  KEEP_LEFT: ["fork", "left"], KEEP_RIGHT: ["fork", "right"], BEAR_LEFT: ["turn", "slight left"], BEAR_RIGHT: ["turn", "slight right"], TURN_LEFT: ["turn", "left"], TURN_RIGHT: ["turn", "right"],
  SHARP_LEFT: ["turn", "sharp left"], SHARP_RIGHT: ["turn", "sharp right"], MAKE_UTURN: ["turn", "uturn"], TRY_MAKE_UTURN: ["turn", "uturn"],
  ENTER_MOTORWAY: ["merge", "straight"], ENTER_FREEWAY: ["merge", "straight"], ENTER_HIGHWAY: ["merge", "straight"], ENTRANCE_RAMP: ["merge", "straight"],
  TAKE_EXIT: ["fork", "left"], MOTORWAY_EXIT_LEFT: ["fork", "left"], MOTORWAY_EXIT_RIGHT: ["fork", "right"],
  ROUNDABOUT_LEFT: ["roundabout", "left"], ROUNDABOUT_RIGHT: ["roundabout", "right"], ROUNDABOUT_CROSS: ["roundabout", "straight"], ROUNDABOUT_BACK: ["roundabout", "uturn"],
};
const LANE: Record<string, string> = { STRAIGHT: "straight", LEFT: "left", RIGHT: "right", SLIGHT_LEFT: "slight left", SLIGHT_RIGHT: "slight right", SHARP_LEFT: "sharp left", SHARP_RIGHT: "sharp right", LEFT_U_TURN: "uturn", RIGHT_U_TURN: "uturn" };

function lanesAt(sections: Any[], at: number) {
  const s = sections.find((x) => x.sectionType === "LANES" && x.startPointIndex <= at && x.endPointIndex >= at - 1);
  const lanes = (s?.lanes ?? []).map((l: Any) => ({ valid: !!l.follow, indications: (l.directions ?? []).map((d: string) => LANE[d] ?? "none") }));
  return lanes.length ? lanes : null;
}

/** TomTom's answer as OSRM's: one leg to each stop, each ending in an "arrive". */
export function asRoute(r: Any, turns: boolean): Route | null {
  const s = r?.summary;
  if (!Number.isFinite(s?.travelTimeInSeconds) || !Number.isFinite(s?.lengthInMeters)) return null;
  const out: Route = { distance: s.lengthInMeters, duration: s.travelTimeInSeconds, delay: s.trafficDelayInSeconds ?? 0 };
  if (!turns) return out;
  const coordinates: Spot[] = (r.legs ?? []).flatMap((l: Any) => l.points ?? []).map((p: Any) => [p.longitude, p.latitude]);
  const sections: Any[] = r.sections ?? [], told: Any[] = (r.guidance?.instructions ?? []).filter((i: Any) => i.maneuver !== "FOLLOW" && i.point);   // FOLLOW: nothing to do
  if (coordinates.length < 2 || told.length < 2) return null;
  const legs: { steps: Step[] }[] = [{ steps: [] }];
  told.forEach((i, n) => {
    const next = told[n + 1], location: Spot = [i.point.longitude, i.point.latitude], at = i.pointIndex ?? 0, name = i.street || i.roadNumbers?.[0] || "";
    const distance = next ? Math.max(0, next.routeOffsetInMeters - i.routeOffsetInMeters) : 0, duration = next ? Math.max(0, next.travelTimeInSeconds - i.travelTimeInSeconds) : 0;
    const steps = legs[legs.length - 1].steps;
    if (/^(ARRIVE|WAYPOINT)/.test(i.maneuver)) {
      steps.push({ distance: 0, duration: 0, name: "", at, maneuver: { type: "arrive", location } });
      if (next) legs.push({ steps: [{ distance, duration, name, at, maneuver: { type: "depart", location } }] });   // a stop: then off again
      return;
    }
    let [type, modifier] = TURNS[i.maneuver] ?? ["continue", "straight"];
    const exit = Number(i.roundaboutExitNumber) || undefined;
    if (type === "roundabout" && !exit) type = "turn";   // no exit to count, so the way it goes
    const lanes = lanesAt(sections, at);
    steps.push({ distance, duration, name, at, maneuver: { type, modifier, exit, location }, ...(lanes ? { intersections: [{ location, lanes }] } : {}) });
  });
  return { ...out, geometry: { type: "LineString", coordinates }, legs,
    jams: sections.filter((x) => x.sectionType === "TRAFFIC" && x.endPointIndex > x.startPointIndex)
      .map((x) => ({ from: x.startPointIndex, to: x.endPointIndex, secs: x.delayInSeconds ?? 0, bad: (x.magnitudeOfDelay ?? 0) >= 2 || x.simpleCategory === "ROAD_CLOSURE" })) };
}

/** who: the driver asking, only to count how often. turns: with the line and the turns; otherwise just how long and how far. */
export async function trafficRoute(who: string, points: Spot[], { turns = false, heading = null as number | null } = {}, wait = 4000): Promise<Route | null> {
  const key = tomtomKey(), now = Date.now();
  if (!key || now < restUntil) return null;
  const mine = (asked.get(who) ?? []).filter((t) => now - t < WINDOW);
  if (mine.length >= MOST) return null;
  asked.set(who, [...mine, now]);
  const q = new URLSearchParams({ key, traffic: "true", departAt: "now", routeType: "fastest", travelMode: "car" });
  if (Number.isFinite(heading)) q.set("vehicleHeading", String(((Math.round(heading!) % 360) + 360) % 360));   // so it doesn't start with a U-turn
  if (turns) { q.set("instructionsType", "coded"); q.set("language", "en-GB"); q.append("sectionType", "traffic"); q.append("sectionType", "lanes"); }
  else q.set("routeRepresentation", "summaryOnly");
  const way = points.map(([lng, lat]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(":");
  try {
    const r = await fetch(`${TOMTOM}/${way}/json?${q}`, { signal: AbortSignal.timeout(wait) });
    if (!r.ok) {
      await r.body?.cancel();
      if (r.status === 401 || r.status === 403 || r.status === 429) restUntil = now + REST;
      console.warn("TomTom route:", r.status);
      return null;
    }
    return asRoute((await r.json()).routes?.[0], turns);
  } catch (e) { console.warn("TomTom route:", (e as Error).name); return null; }   // only the name: fetch's own message can hold the address, and so the key
}
/** Without the traffic: the free route server, as the driver app does by itself. For the pages that don't ask it themselves. */
export async function freeRoute(points: Spot[], wait = 5000): Promise<Route | null> {
  try {
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${points.map(([lng, lat]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join(";")}?overview=full&geometries=geojson`, { signal: AbortSignal.timeout(wait) });
    return (await r.json()).routes?.[0] ?? null;
  } catch (e) { console.warn("Free route:", (e as Error).name); return null; }
}
