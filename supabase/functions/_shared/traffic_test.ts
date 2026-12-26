import { assert, assertEquals } from "jsr:@std/assert";
import { asRoute, places, startAgain, trafficRoute } from "./traffic.ts";

const P = (n: number) => ({ latitude: 51.5 + n / 1000, longitude: -0.1 });
const say = (maneuver: string, pointIndex: number, routeOffsetInMeters: number, travelTimeInSeconds: number, more = {}) => ({ maneuver, pointIndex, routeOffsetInMeters, travelTimeInSeconds, point: P(pointIndex), ...more });
const answer = { summary: { lengthInMeters: 1000, travelTimeInSeconds: 600, trafficDelayInSeconds: 240 }, legs: [{ points: [P(0), P(1), P(2)] }, { points: [P(2), P(3), P(4)] }],
  sections: [{ sectionType: "TRAFFIC", startPointIndex: 1, endPointIndex: 2, simpleCategory: "JAM", magnitudeOfDelay: 3, delayInSeconds: 240 },
    { sectionType: "LANES", startPointIndex: 0, endPointIndex: 1, lanes: [{ directions: ["LEFT", "STRAIGHT"], follow: "LEFT" }, { directions: ["STRAIGHT"] }] }],
  guidance: { instructions: [say("DEPART", 0, 0, 0, { street: "Strand" }), say("TURN_LEFT", 1, 200, 60, { street: "Savoy Street" }), say("FOLLOW", 1, 250, 80), say("WAYPOINT_LEFT", 2, 500, 400),
    say("ROUNDABOUT_CROSS", 4, 700, 450, { roundaboutExitNumber: 2, roadNumbers: ["A4"] }), say("ARRIVE", 5, 1000, 600)] } };
/** Runs with a stand-in for TomTom, which keeps what it was asked. */
async function withTomTom(status: number, go: (urls: string[]) => Promise<void>, key = "secret-key") {
  const real = globalThis.fetch, urls: string[] = [], warn = console.warn; startAgain(); console.warn = () => {};
  if (key) Deno.env.set("TOMTOM_API_KEY", key); else Deno.env.delete("TOMTOM_API_KEY");
  globalThis.fetch = ((u: string) => { urls.push(String(u)); return Promise.resolve(new Response(JSON.stringify({ routes: [answer] }), { status })); }) as typeof fetch;
  try { await go(urls); } finally { globalThis.fetch = real; console.warn = warn; Deno.env.delete("TOMTOM_API_KEY"); }
}
const A: [number, number] = [-0.1, 51.5], B: [number, number] = [-0.12, 51.52];

Deno.test("the turns, times and stops come out as the app reads them", () => {
  const r = asRoute(answer, true)!;
  assertEquals(r.legs!.map((l) => l.steps.map((s) => s.maneuver.type)), [["depart", "turn", "arrive"], ["depart", "roundabout", "arrive"]]);
  const all = r.legs!.flatMap((l) => l.steps);
  assertEquals(all.reduce((n, s) => n + s.distance, 0), 1000); assertEquals(all.reduce((n, s) => n + s.duration, 0), 600);
  assertEquals([all[1].name, all[1].maneuver.modifier, all[4].maneuver.exit, all[4].name], ["Savoy Street", "left", 2, "A4"]);
  assertEquals(r.jams, [{ from: 1, to: 2, secs: 240, bad: true }]);
  assertEquals(r.geometry!.coordinates.length, 6);
});
Deno.test("the lanes at a turn", () => {
  const [, turn, stop] = asRoute(answer, true)!.legs![0].steps;
  assertEquals(turn.intersections, [{ location: turn.maneuver.location, lanes: [{ valid: true, indications: ["left", "straight"] }, { valid: false, indications: ["straight"] }] }]);
  assertEquals(stop.intersections, undefined);
});
Deno.test("a roundabout with no exit number is a turn", () => {
  const x = structuredClone(answer); delete (x.guidance.instructions[4] as { roundaboutExitNumber?: number }).roundaboutExitNumber;
  assertEquals(asRoute(x, true)!.legs![1].steps[1].maneuver.type, "turn");
});
Deno.test("only places in and around Britain", () => {
  assertEquals(places([A, B]), [A, B]);
  for (const x of [null, [], [A], [A, [2.35, 48.85]], [A, ["x", 51]], [A, null], Array(13).fill(A)]) assertEquals(places(x), null);
});
Deno.test("just the time and distance unless the turns are wanted", () => withTomTom(200, async (urls) => {
  assertEquals(await trafficRoute("d", [A, B]), { distance: 1000, duration: 600, delay: 240 });
  assert(urls[0].includes("/51.50000,-0.10000:51.52000,-0.12000/json?") && urls[0].includes("summaryOnly") && !urls[0].includes("instructionsType"));
  await trafficRoute("d", [A, B], { turns: true, heading: 361.2 });
  assert(urls[1].includes("sectionType=traffic&sectionType=lanes") && urls[1].includes("vehicleHeading=1") && !urls[1].includes("summaryOnly"));
}));
Deno.test("no key: TomTom isn't asked", () => withTomTom(200, async (urls) => { assertEquals(await trafficRoute("d", [A, B]), null); assertEquals(urls.length, 0); }, ""));
Deno.test("allowance used up: it's left alone for a while", () => withTomTom(403, async (urls) => {
  assertEquals(await trafficRoute("d", [A, B]), null); assertEquals(await trafficRoute("e", [A, B]), null); assertEquals(urls.length, 1);
}));
Deno.test("one driver's app can't use up everyone's", () => withTomTom(200, async (urls) => {
  for (let i = 0; i < 60; i++) await trafficRoute("d", [A, B]);
  assertEquals(urls.length, 40); assert(await trafficRoute("e", [A, B]));
}));
