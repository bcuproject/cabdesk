import { assertEquals } from "jsr:@std/assert@1";
import { fareFor, postcodeOf } from "./fare.ts";
import { autoPrice, type Trip } from "./reader.ts";

// Coventry CV1 2BW and about 10 road miles north (made-up points, so no network)
const PTS: Record<string, { lat: number; lng: number }> = {
  "CV1 2BW": { lat: 52.4068, lng: -1.5197 },
  "CV11 4AA": { lat: 52.5168, lng: -1.4697 },
};
const geo = async (pc: string) => PTS[pc] ?? null;
const tariff = { base_pence: 400, per_mile_pence: 300, min_pence: 1500, night_pct: 20, airport_pence: 500, fixed: [{ a: "Heathrow", b: "Central", pence: 8500 }], zones: [{ name: "Central", places: ["W1", "SW1"] }] };
const DAY = "2026-12-09T12:00:00Z", NIGHT = "2026-12-09T23:00:00Z";

Deno.test("postcodes are found in an address", () => {
  assertEquals(postcodeOf("52a David Road, Coventry cv1 2bw"), "CV1 2BW");
  assertEquals(postcodeOf("Coventry station"), "");
});

Deno.test("a fixed price wins, either way round, through a zone", async () => {
  const f = await fareFor(tariff, "Park Lane W1K 1BE", "Heathrow Terminal 5", DAY, [], geo);
  assertEquals("pence" in f && f.pence, 8500);
});

Deno.test("tariff: miles from the postcodes, nights add the percentage, to the nearest 50p", async () => {
  const day = await fareFor(tariff, "A CV1 2BW", "B CV11 4AA", DAY, [], geo);
  const night = await fareFor(tariff, "A CV1 2BW", "B CV11 4AA", NIGHT, [], geo);
  if (!("pence" in day) || !("pence" in night)) throw new Error("no price");
  assertEquals(day.pence % 50, 0);
  assertEquals(night.pence > day.pence, true);
});

Deno.test("no postcode, or one that doesn't exist: no price", async () => {
  assertEquals("error" in await fareFor(tariff, "Coventry station", "B CV11 4AA", DAY, [], geo), true);
  assertEquals("error" in await fareFor(tariff, "A ZZ1 1ZZ", "B CV11 4AA", DAY, [], geo), true);
});

const trip = (o: Partial<Trip> = {}): Trip => ({
  pickup: "52a David Road, Coventry", dropoff: "Nuneaton", vias: [], date: "", time: "", asap: true, pax: 1, bags: 0, flight: "", name: "", notes: "",
  postcodes: { pickup: "CV1 2BW", dropoff: "CV11 4AA", vias: [] }, ...o,
});
const firm = (settings: Record<string, unknown>) => ({ company_id: "c", name: "Firm", settings: { tariff, ...settings } });

Deno.test("automatic prices: only when switched on, under the limit, with postcodes we could check", async () => {
  assertEquals(await autoPrice(firm({}), trip(), DAY, geo), null);
  const p = await autoPrice(firm({ auto_quote: true }), trip(), DAY, geo);
  assertEquals(p !== null && p.guessed, "CV1 2BW, CV11 4AA");
  assertEquals(await autoPrice(firm({ auto_quote: true, auto_quote_max_pence: 1000 }), trip(), DAY, geo), null);
  assertEquals(await autoPrice(firm({ auto_quote: true }), trip({ postcodes: { pickup: "", dropoff: "CV11 4AA", vias: [] } }), DAY, geo), null);
  const fixed = await autoPrice(firm({ auto_quote: true }), trip({ pickup: "Heathrow T5", dropoff: "The Ritz, Piccadilly W1J 9BR", postcodes: { pickup: "", dropoff: "", vias: [] } }), DAY, geo);
  assertEquals(fixed?.pence, 8500);
  assertEquals(fixed?.guessed, "");
});
