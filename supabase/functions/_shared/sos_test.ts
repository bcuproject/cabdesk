import { sosPlace } from "./sos.ts";
const now = Date.parse("2026-01-01T12:00:00Z"), at = (s: number) => new Date(now - s * 1000).toISOString(), here = { lat: 51.5, lng: -0.12 };
const is = (got: unknown, want: unknown, what: string) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}`); };
Deno.test("SOS: a position keeps the time the phone got it", () => {
  is(sosPlace({ ...here, ago: 3000 }, null, now), { ...here, seen_at: at(3000) }, "first, 50 minutes old");
  is(sosPlace({ ...here, ago: 0 }, { ...here, seen_at: at(60) }, now), { ...here, seen_at: at(0) }, "standing still, but a fresh position");
  is(sosPlace({ ...here, ago: 3000 }, { ...here, seen_at: at(3000) }, now), null, "the same one again");
  is(sosPlace({ ...here, ago: 3000 }, { lat: 51.6, lng: 0, seen_at: at(60) }, now), null, "older than the office has");
  is(sosPlace({ ...here, ago: 3000 }, { lat: null, lng: null, seen_at: at(60) }, now), { ...here, seen_at: at(3000) }, "none before, so an old one helps");
});
Deno.test("SOS: apps that don't say how old the position is", () => {
  is(sosPlace(here, null, now), { ...here, seen_at: at(0) }, "first");
  is(sosPlace(here, { ...here, seen_at: at(3000) }, now), null, "the same spot isn't news");
  is(sosPlace({ lat: 51.50735091234567, lng: -0.12775831234567891 }, { lat: 51.5073509123457, lng: -0.127758312345679, seen_at: at(3000) }, now), null, "nor as the database rounds it");
  is(sosPlace({ lat: 51.6, lng: 0 }, { ...here, seen_at: at(3000) }, now), { lat: 51.6, lng: 0, seen_at: at(0) }, "moved");
});
Deno.test("SOS: no usable position", () => {
  for (const p of [{}, { lat: null, lng: null }, { lat: "x", lng: 0 }, { lat: 10, lng: 0 }, { lat: 0, lng: 0 }]) is(sosPlace(p, null, now), null, JSON.stringify(p));
});
