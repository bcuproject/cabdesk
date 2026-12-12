import { assertEquals } from "jsr:@std/assert";
import { bestGuess, bestPlace, checkTrip, isKnown, type MapLookups, partsOf } from "./map_check.ts";

Deno.test("partsOf splits a place into venue, number, street and town", () => {
  assertEquals(partsOf("43 Derby Road, Birmingham"), { venue: "", number: "43", street: "Derby Road", town: "Birmingham" });
  assertEquals(partsOf("Sweet Spot, Coventry"), { venue: "Sweet Spot", number: "", street: "", town: "Coventry" });
  assertEquals(partsOf("Sweet Spot, Far Gosford Street, Coventry"), { venue: "Sweet Spot", number: "", street: "Far Gosford Street", town: "Coventry" });
  assertEquals(partsOf("1214A Warwick Road, Acocks Green, Birmingham"), { venue: "", number: "1214A", street: "Warwick Road", town: "Birmingham" });
  assertEquals(partsOf("52a David Road, coventry CV1 2BW"), { venue: "", number: "52a", street: "David Road", town: "Coventry" });
  assertEquals(partsOf("Sweet Spot, Hall Green"), { venue: "Sweet Spot", number: "", street: "", town: "Hall Green" });
  assertEquals(partsOf("Far Gosford Street"), { venue: "", number: "", street: "Far Gosford Street", town: "" });
  assertEquals(partsOf("Coventry railway station").venue, "Coventry railway station");
});

Deno.test("isKnown matches the customer's own places, whatever the case and commas", () => {
  const known = "Places this customer has used before (most used first):\n- 43 Dovey Road, Birmingham\n- Sweet Spot, Far Gosford Street, Coventry";
  assertEquals(isKnown("43 dovey road birmingham", known), true);
  assertEquals(isKnown("43 Derby Road, Birmingham", known), false);
});

Deno.test("bestPlace takes only one clear match with a street", () => {
  const a = { name: "Sweet Spot", street: "Far Gosford Street", town: "Coventry", s: 1 };
  assertEquals(bestPlace("sweet spot", [a]), a);
  assertEquals(bestPlace("sweet spot", [{ ...a, s: 0.4 }]), null);
  assertEquals(bestPlace("sweet spot", [a, { ...a, street: "High Street", s: 0.95 }]), null);
  assertEquals(bestPlace("sweet spot", [a, { ...a, s: 0.95 }]), a);   // same street twice: still clear
});

Deno.test("bestGuess only names a single closest street", () => {
  assertEquals(bestGuess([{ name: "Darby Road", d: 1 }, { name: "Digby Road", d: 2 }]), "Darby Road");
  assertEquals(bestGuess([{ name: "Digby Road", d: 2 }]), "");      // too far off to guess: ask them to spell it
  assertEquals(bestGuess([{ name: "Darby Road", d: 1 }, { name: "Dorby Road", d: 1 }]), "");
  assertEquals(bestGuess([]), "");
});

const look = (streets: Record<string, any>, places: Record<string, any[]> = {}): MapLookups => ({
  street: async (s, t) => streets[`${s}|${t}`] ?? { known: false },
  place: async (n) => places[n.toLowerCase()] ?? [],
});
const trip = (pickup: string, dropoff: string) => ({ pickup, dropoff, vias: [] as string[], postcodes: { pickup: "", dropoff: "", vias: [] as string[] } });

Deno.test("checkTrip questions a street that isn't in that town", async () => {
  const r = await checkTrip(trip("43 Derby Road, Birmingham", "46 Douglas Road, Birmingham"), "", look({
    "Derby Road|Birmingham": { known: true, found: false, similar: [{ name: "Darby Road", d: 1 }, { name: "Digby Road", d: 2 }] },
    "Douglas Road|Birmingham": { known: true, found: true, pc_district: "B27" },
  }));
  assertEquals(r.missing.length, 1);
  assertEquals(r.missing[0].ask, "I couldn't find Derby Road in Birmingham. Did you mean Darby Road?");
  assertEquals(r.missing[0].note, "⚠ Street not found on the map: Derby Road, Birmingham (maybe Darby Road?)");
  assertEquals(r.missing[0].key, "derby road|birmingham");
});

Deno.test("checkTrip asks to spell when nothing is close, and leaves towns it doesn't know alone", async () => {
  const r = await checkTrip(trip("9 Zzz Road, Birmingham", "1 High Street, Leeds"), "", look({
    "Zzz Road|Birmingham": { known: true, found: false, similar: [] },
  }));
  assertEquals(r.missing.map((m) => m.ask), ["I couldn't find Zzz Road in Birmingham. Could you spell the street name for me, letter by letter?"]);
});

Deno.test("checkTrip turns a place name into its address, but past places win", async () => {
  const hit = { name: "Sweet Spot", housenumber: "95", street: "Far Gosford Street", town: "Coventry", postcode: "CV1 5EA", s: 1 };
  const r = await checkTrip(trip("Sweet Spot, Coventry", "Coventry railway station"), "", look({}, { "sweet spot": [hit] }));
  assertEquals(r.trip.pickup, "Sweet Spot, 95 Far Gosford Street, Coventry");
  assertEquals(r.trip.postcodes.pickup, "CV1 5EA");
  assertEquals(r.trip.dropoff, "Coventry railway station");
  const known = "- Sweet Spot, Coventry";
  const r2 = await checkTrip(trip("Sweet Spot, Coventry", "Coventry railway station"), known, look({}, { "sweet spot": [hit] }));
  assertEquals(r2.trip.pickup, "Sweet Spot, Coventry");
});

Deno.test("checkTrip never fails the booking when the lookup fails", async () => {
  const broken: MapLookups = { street: () => Promise.reject(new Error("down")), place: () => Promise.reject(new Error("down")) };
  const r = await checkTrip(trip("43 Derby Road, Birmingham", "Sweet Spot, Coventry"), "", broken);
  assertEquals(r.missing, []);
  assertEquals(r.trip.pickup, "43 Derby Road, Birmingham");
});
