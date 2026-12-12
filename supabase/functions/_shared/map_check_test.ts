import { assert, assertEquals } from "jsr:@std/assert";
/** The question names what we heard, where, and ends with what we offer (said a few ways). */
const assertAsk = (ask: string, heard: string, end: string) => assert(ask.includes(heard) && ask.endsWith(end), ask);
import { bestPlace, guesses, checkTrip, isKnown, type MapLookups, partsOf } from "./map_check.ts";

Deno.test("partsOf splits a place into venue, number, street and town", () => {
  assertEquals(partsOf("43 Derby Road, Birmingham"), { venue: "", number: "43", street: "Derby Road", town: "Birmingham" });
  assertEquals(partsOf("Sweet Spot, Coventry"), { venue: "Sweet Spot", number: "", street: "", town: "Coventry" });
  assertEquals(partsOf("Sweet Spot, Far Gosford Street, Coventry"), { venue: "Sweet Spot", number: "", street: "Far Gosford Street", town: "Coventry" });
  assertEquals(partsOf("1214A Warwick Road, Acocks Green, Birmingham"), { venue: "", number: "1214A", street: "Warwick Road", town: "Birmingham" });
  assertEquals(partsOf("52a David Road, coventry CV1 2BW"), { venue: "", number: "52a", street: "David Road", town: "Coventry" });
  assertEquals(partsOf("Sweet Spot, Hall Green"), { venue: "Sweet Spot", number: "", street: "", town: "Hall Green" });
  assertEquals(partsOf("Far Gosford Street"), { venue: "", number: "", street: "Far Gosford Street", town: "" });
  assertEquals(partsOf("Coventry railway station").venue, "Coventry railway station");
  assertEquals(partsOf('10 "Beccary Street", Coventry'), { venue: "", number: "10", street: "Beccary Street", town: "Coventry" });
  // short road types are streets; a name without one is a place name
  assertEquals(partsOf("10 Buigginhll Cresc, Coventry"), { venue: "", number: "10", street: "Buigginhll Cresc", town: "Coventry" });
  assertEquals(partsOf("Sweetspot, Coventry"), { venue: "Sweetspot", number: "", street: "", town: "Coventry" });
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

Deno.test("guesses offers the top street when it's clearly ahead, the top two when close, else none", () => {
  // scores as the database gave them for real mishearings (migration 057)
  assertEquals(guesses([{ name: "Vecqueray Street", score: 0.67, d: 3 }, { name: "Vine Street", score: 0.54, d: 5 }]), ["Vecqueray Street"]);
  assertEquals(guesses([{ name: "Davey Road", score: 0.73, d: 3 }, { name: "Dovey Road", score: 0.73, d: 3 }, { name: "Digby Road", score: 0.71, d: 2 }]), ["Davey Road", "Dovey Road"]);
  assertEquals(guesses([{ name: "Dovey Road", score: 0.88, d: 3, mine: true }, { name: "Davey Road", score: 0.73, d: 3 }]), ["Dovey Road"]);
  assertEquals(guesses([{ name: "Warwick Road", score: 0.66, d: 2 }, { name: "Wallace Road", score: 0.52, d: 4 }]), ["Warwick Road"]);
  assertEquals(guesses([{ name: "Alton Road", score: 0.5, d: 3 }]), []);
  assertEquals(guesses([]), []);
});

const look = (streets: Record<string, any>, places: Record<string, any[]> = {}): MapLookups => ({
  street: async (s, t, known, near) => streets[`${s}|${t}`] ?? (s === "Echo Road" ? { known: true, found: false, similar: [{ name: `${known.join("+")}|${near}`, score: 1, d: 0, sd: 0 }] } : { known: false }),
  place: async (n) => places[n.toLowerCase()] ?? [],
});
const trip = (pickup: string, dropoff: string) => ({ pickup, dropoff, vias: [] as string[], postcodes: { pickup: "", dropoff: "", vias: [] as string[] } });

Deno.test("checkTrip questions a street that isn't in that town", async () => {
  const r = await checkTrip(trip("43 Derby Road, Birmingham", "46 Douglas Road, Birmingham"), "", look({
    "Derby Road|Birmingham": { known: true, found: false, similar: [{ name: "Dovey Road", score: 0.73, d: 3, sd: 0 }, { name: "Davey Road", score: 0.73, d: 3, sd: 0 }] },
    "Douglas Road|Birmingham": { known: true, found: true, pc_district: "B27" },
  }));
  assertEquals(r.missing.length, 1);
  assertAsk(r.missing[0].ask, "Derby Road in Birmingham", "Dovey Road or Davey Road?");
  assertEquals(r.missing[0].note, "⚠ Street not found on the map: Derby Road, Birmingham (maybe Dovey Road or Davey Road?)");
  assertEquals(r.missing[0].key, "derby road|birmingham");
});

Deno.test("checkTrip asks to spell when nothing is close, and leaves towns it doesn't know alone", async () => {
  const r = await checkTrip(trip("9 Zzz Road, Birmingham", "1 High Street, Leeds"), "", look({
    "Zzz Road|Birmingham": { known: true, found: false, similar: [] },
  }));
  assertEquals(r.missing.length, 1);
  assertAsk(r.missing[0].ask, "Zzz Road in Birmingham", "letter by letter?");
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

Deno.test("checkTrip gives the database the caller's own streets and the other end of the trip", async () => {
  const known = "Places this customer has used before:\n- 43 Dovey Road, Birmingham\n- Sweet Spot, Far Gosford Street, Coventry\n- Coventry railway station";
  const r = await checkTrip(trip("1 Echo Road, Birmingham", "46 Douglas Road, Birmingham"), known, look({}));
  assertEquals(r.missing[0].guess, "Dovey Road+Far Gosford Street|Douglas Road");
});

Deno.test("checkTrip uses the firm's home town for a street given without one", async () => {
  const r = await checkTrip(trip("12 Vaqueray Street", "Coventry railway station"), "", look({
    "Vaqueray Street|Coventry": { known: true, found: false, similar: [{ name: "Vecqueray Street", score: 0.9, d: 2, sd: 1 }] },
  }), "Coventry");
  assertAsk(r.missing[0].ask, "Vaqueray Street in Coventry", "Vecqueray Street?");
  const none = await checkTrip(trip("12 Vaqueray Street", "Coventry railway station"), "", look({}));
  assertEquals(none.missing, []);
});

Deno.test("checkTrip still checks a street they've used before (a past request may have been misheard)", async () => {
  const known = "Places this customer has used before:\n- 10 Beccary Street, Coventry";
  const r = await checkTrip(trip("10 Beccary Street, Coventry", "Coventry railway station"), known, look({
    "Beccary Street|Coventry": { known: true, found: false, similar: [{ name: "Vecqueray Street", score: 0.65, d: 4 }, { name: "Berry Street", score: 0.62, d: 2 }] },
  }));
  assertAsk(r.missing[0].ask, "Beccary Street in Coventry", "Vecqueray Street or Berry Street?");
});

Deno.test("checkTrip splits a place name said before its street", async () => {
  const lk: MapLookups = {
    street: async (st) => st === "Peppers Far Gosford Street"
      ? { known: true, found: true, street: "Far Gosford Street", venue: "peppers", place: { name: "Peppers Grill", street: "Far Gosford Street", s: 1 } }
      : st === "The Bar Far Gosford Street" ? { known: true, found: true, street: "Far Gosford Street", venue: "the bar", place: null }
      : { known: true, found: true },
    place: async () => [],
  };
  const trip = { pickup: "Peppers Far Gosford Street, Coventry", dropoff: "The Bar Far Gosford Street, Coventry", vias: [], postcodes: { pickup: "", dropoff: "", vias: [] } };
  const r = await checkTrip(trip, "", lk);
  assertEquals(r.missing, []);
  assertEquals(r.trip.pickup, "Peppers Grill, Far Gosford Street, Coventry");
  assertEquals(r.trip.dropoff, "The Bar, Far Gosford Street, Coventry");
});

Deno.test("checkTrip writes a street with its spaces as the map has them", async () => {
  const lk: MapLookups = { street: async () => ({ known: true, found: true, street: "Lake View Road" }), place: async () => [] };
  const trip = { pickup: "110 Lakeview Road, Coventry", dropoff: "", vias: [], postcodes: { pickup: "", dropoff: "", vias: [] } };
  const r = await checkTrip(trip, "", lk);
  assertEquals([r.missing, r.trip.pickup], [[], "110 Lake View Road, Coventry"]);
});
