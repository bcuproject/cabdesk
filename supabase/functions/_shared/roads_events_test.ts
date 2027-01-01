import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { closed, geohash, merge, skiddleEvents, ticketmasterEvents, tflItem } from "./roads_events.ts";
import { arrivals, lateBy, readArrivals, startAgain } from "./rail.ts";

const now = Date.parse("2027-01-04T18:00:00Z"), at = (h: number) => new Date(now + h * 3600000).toISOString();
const road = (x = {}) => ({ id: "TIMS-1", point: "[-0.14,51.5]", severity: "Moderate", category: "Works", subCategory: "Utility works", location: "[A4] PICCADILLY (W1J) (Westminster)", comments: "", startDateTime: at(-5), endDateTime: at(5), ...x });

Deno.test("closed, by TfL's streets or its words", () => {
  assert(closed(road({ streets: [{ closure: "Open" }, { closure: "Closed" }] })));
  for (const comments of ["Road is closed due to Thames Water works.", "Road closed to facilitate highway authority works.", "Parkway is closed southbound between Delancey Street and Park Village East.",
    "The bridge is closed to facilitate local borough works.", "Park Lane (W1K) is closed. Use another way.", "All lanes are closed.", "Road closed between High Street and Station Road."]) assert(closed(road({ comments })), comments);
});
Deno.test("not closed: a lane, a pavement, or a closure that's over or still to come", () => {
  for (const comments of ["Lane four (of four) closed to facilitate collaborative works.", "The nearside lane is closed.", "The footway is closed.", "Bank Station is closed.", "The road will be closed from Monday.", "The road has now re-opened.", "Use an alternative route. Delays are possible."])
    assert(!closed(road({ comments })), comments);
  assert(!closed(road({ streets: [{ closure: "Open" }] })));
  // as TfL had it on 1 January 2027
  const slip = "[A40] Western Avenue (Westbound) at the junction of Oldfield Lane South - Lane one (of two), on the entry slip, is closed to facilitate Affinity Water works. Traffic is flowing well.";
  assert(!closed(road({ comments: slip }))); assert(!closed(road({ comments: slip, streets: [{ closure: "Closed" }] })));
});
Deno.test("live, planned and over are kept apart", () => {
  assertEquals(tflItem(road(), now)?.state, "live");
  assertEquals(tflItem(road({ startDateTime: at(3) }), now)?.state, "planned");
  assertEquals(tflItem(road({ endDateTime: at(-1) }), now), null);
  const nights = { startDateTime: at(-500), endDateTime: at(500), recurringSchedules: [{ startTime: at(-20), endTime: at(-12) }, { startTime: at(4), endTime: at(12) }] }, x = tflItem(road(nights), now)!;
  assertEquals([x.state, x.starts_at, x.ends_at], ["planned", at(4), at(12)]);
});
Deno.test("a minimal problem is left out unless the road is closed, and both of TfL's texts are kept", () => {
  assertEquals(tflItem(road({ severity: "Minimal" }), now), null);
  const x = tflItem(road({ severity: "Minimal", comments: "Road closed for works.", currentUpdate: "Traffic is flowing well." }), now)!;
  assertEquals([x.closed, x.road, x.detail, x.lat, x.lng], [true, "PICCADILLY (W1J) (Westminster)", "Road closed for works. Traffic is flowing well.", 51.5, -0.14]);
});

const tm = (x = {}, dates = {}) => ({ id: "1", name: "A Concert", classifications: [{ segment: { name: "Music" } }], dates: { start: { dateTime: at(1) }, status: { code: "onsale" }, ...dates }, _embedded: { venues: [{ name: "The O2", location: { latitude: "51.503", longitude: "0.003" } }] }, ...x });
const evs = (...events: unknown[]) => ticketmasterEvents({ _embedded: { events } });
Deno.test("an event's finish is the one given, or worked out and said to be", () => {
  const [a] = evs(tm()), [b] = evs(tm({}, { end: { dateTime: at(3.5) } }));
  assertEquals([a.ends_at, a.about, a.big], [at(4), true, true]); assertEquals([b.ends_at, b.about], [at(3.5), false]);
  assertEquals(evs(tm({}, { status: { code: "cancelled" } }), tm({}, { status: { code: "postponed" } }), tm({}, { start: { dateTime: at(1), timeTBA: true } })), []);
  assertEquals([ticketmasterEvents({}), skiddleEvents({ results: [] })], [[], []]);
});
Deno.test("one list: no doubles, nothing over, nothing for tomorrow", () => {
  const sk = (id: string, name: string, start: string, end: string) => skiddleEvents({ results: [{ id, eventname: "X", venue: { name, latitude: 51.5, longitude: 0.003 }, startdate: start, enddate: end }] });
  const list = merge(evs(tm(), tm({ id: "2", name: "A Concert VIP" })), [...sk("9", "O2", at(1), at(3)), ...sk("8", "Small Club", at(-5), at(-1)), ...sk("7", "Small Club", at(7), at(9)), ...sk("6", "Small Club", at(0), at(2))], now);
  assertEquals(list.map((e) => [e.id, e.ends_at, e.about]), [["sk:6", at(2), false], ["tm:1", at(3), false]]);
});
Deno.test("a geohash", () => assertEquals(geohash(57.64911, 10.40744, 11), "u4pruydqqvj"));

const trains = [{ sta: "18:10", eta: "On time", platform: "2", origin: [{ locationName: "London Euston" }] }, { sta: "18:20", eta: "Cancelled", origin: [] }, { sta: "23:58", eta: "00:10", origin: [{ locationName: "Rugby" }] }];
Deno.test("arrivals, in any of National Rail's shapes", () => {
  const a = readArrivals({ trainServices: trains });
  assertEquals([a[0].from, a[1].cancelled, lateBy(a[2].sta, a[2].eta)], ["London Euston", true, 12]);
  assertEquals(readArrivals({ GetStationBoardResult: { trainServices: { service: trains } } }).length, 3);
  assertEquals(readArrivals({ trainServices: null }), []);
});
Deno.test("with the key National Rail is asked; a fault is left alone for a while and isn't taken for no trains", async () => {
  const real = globalThis.fetch, asked: [string, string | null][] = [];
  let status = 200;
  globalThis.fetch = ((u: string, o: RequestInit) => { asked.push([u, new Headers(o.headers).get("x-apikey")]); return Promise.resolve(new Response(JSON.stringify({ trainServices: trains }), { status })); }) as typeof fetch;
  try {
    Deno.env.set("RAIL_API_KEY", "k"); startAgain();
    assertEquals((await arrivals("COV", 30)).length, 3); await arrivals("COV", 30);
    assertEquals(asked.length, 1); assert(asked[0][0].startsWith("https://api1.raildata.org.uk/") && asked[0][0].includes("/COV?") && asked[0][1] === "k");
    Deno.env.delete("RAIL_API_KEY"); startAgain(); status = 500;
    await assertRejects(() => arrivals("COV", 30)); await assertRejects(() => arrivals("RUG", 30));
    assertEquals(asked.length, 2); assertEquals(asked[1][1], null);
  } finally { globalThis.fetch = real; Deno.env.delete("RAIL_API_KEY"); startAgain(); }
});
