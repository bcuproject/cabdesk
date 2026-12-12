// deno test supabase/functions/_shared/reader_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { cleanCard } from "./flights.ts";
import { cardInfo, clean, londonToUtc, nextStep, type Reading } from "./reader.ts";

Deno.test("London times become UTC, winter and summer", () => {
  assertEquals(londonToUtc("2026-12-11", "09:00"), "2026-12-11T09:00:00.000Z");
  assertEquals(londonToUtc("2027-07-01", "09:00"), "2027-07-01T08:00:00.000Z");
  assertEquals(londonToUtc("2027-02-30", "09:00"), "");
  assertEquals(londonToUtc("2027-02-10", "25:00"), "");
});

const base = (o: Partial<Reading["trip"]> = {}, question = ""): Reading => clean({
  kind: "booking", question, job_ref: "", summary: "", reply: "",
  trip: { pickup: "Sofitel London Gatwick", dropoff: "Sloane Square Hotel", vias: [], date: "2026-12-11", time: "09:00",
    asap: false, pax: 1, bags: 0, flight: "", name: "", notes: "", ...o },
})!;
const now = new Date("2026-12-08T18:10:00Z");

Deno.test("a complete future trip becomes a request", () => {
  assertEquals(nextStep(base(), now), { pickupAt: "2026-12-11T09:00:00.000Z" });
});

Deno.test("Max's Gatwick message: a date that has passed is asked about, even if Claude didn't", () => {
  const s = nextStep(base({ date: "2026-12-04" }), now);
  assertEquals("ask" in s && s.ask.startsWith("Just to check, Fri 4 Dec"), true);
});

Deno.test("Claude's own question wins, and missing pieces are asked for", () => {
  assertEquals(nextStep(base({}, "Which hotel in Sloane Square is it?"), now), { ask: "Which hotel in Sloane Square is it?" });
  assertEquals("ask" in nextStep(base({ dropoff: "" }), now), true);
  assertEquals("ask" in nextStep(base({ time: "" }), now), true);
});

Deno.test("odd answers from Claude are cleaned or refused", () => {
  assertEquals(clean({ kind: "delete everything" }), null);
  const r = clean({ kind: "booking", trip: { pax: 999, bags: -3, date: "4th Dec", flight: "ba 123 ", vias: "x" }, question: 5 })!;
  assertEquals([r.trip.pax, r.trip.bags, r.trip.date, r.trip.flight, r.trip.vias, r.question], [200, 0, "", "BA123", [], "5"]);
});

Deno.test("a boarding card is kept in the same shape as the booking form's", () => {
  const info = cardInfo({ found: true, flight: "BA2716", date: "2026-12-11", airline: "British Airways", from_iata: "LGW", from_name: "London Gatwick",
    to_iata: "JER", to_name: "Jersey", dep_time: "07:10", arr_time: "08:05", dep_terminal: "", arr_terminal: "", arr_date: "", aircraft: "" }, now);
  assertEquals(info, { flight: "BA2716", date: "2026-12-11", airline: "British Airways", from_iata: "LGW", from_name: "London Gatwick",
    to_iata: "JER", to_name: "Jersey", dep_time: "07:10", arr_time: "08:05", source: "card", read_at: now.toISOString() });
});

Deno.test("'need it now' becomes a request for now, without asking for a time", () => {
  assertEquals(nextStep(base({ date: "", time: "", asap: true }), now), { pickupAt: "2026-12-08T18:10:00.000Z" });
  assertEquals(nextStep(base({ date: "", time: "", asap: true }), new Date("2026-12-08T18:11:30Z")), { pickupAt: "2026-12-08T18:15:00.000Z" });
  // "in an hour" with asap: the time they gave wins
  assertEquals(nextStep(base({ date: "2026-12-08", time: "19:30", asap: true }), now), { pickupAt: "2026-12-08T19:30:00.000Z" });
});

Deno.test("an airline app screen without a flight number still counts (BA trip overview)", () => {
  const c = cleanCard({ found: true, flight: "", date: "2026-11-17", airline: "British Airways", from_iata: "SCL", from_name: "Santiago",
    to_iata: "LHR", to_name: "London Heathrow", dep_time: "13:15", arr_time: "06:35", dep_terminal: "", arr_terminal: "", aircraft: "", arr_date: "2026-11-18" });
  assertEquals(c.found, true);
  assertEquals(c.arr_date, "2026-11-18");
  assertEquals(cleanCard({ found: true, flight: "", date: "", airline: "BA" }).found, false);   // no route and day: not enough
});

Deno.test("the end of a phone call is short: the trip was just read back", async () => {
  const { spokenBooking } = await import("./reader.ts");
  assertEquals(spokenBooking(2050, () => 0), "Lovely, that's gone through to the office. It'll be £20.50.");
  assertEquals(spokenBooking(null, () => 0), "Lovely, that's gone through to the office.");
  assertEquals(spokenBooking(1500, () => 0.99), "Brilliant, that's in for you. The fare's £15.");
});

Deno.test("a trip read back in a few words before a call makes the request", async () => {
  const { tripWords, readBack } = await import("./reader.ts");
  const now = new Date("2026-12-11T12:00:00Z");
  assertEquals(tripWords("2026-12-11T15:00:00Z", false, ["Dovey Road", "Coventry station"], now), "today at 3pm, from Dovey Road to Coventry station");
  assertEquals(tripWords("2026-12-12T09:30:00Z", false, ["Euston", "Kings Cross", "Heathrow"], now), "tomorrow at 9:30am, from Euston via Kings Cross to Heathrow");
  const t = { pickup: "10 Vecqueray Street, Coventry", vias: [], dropoff: "Coventry railway station", asap: true, pax: 2 };
  assertEquals(readBack("2026-12-11T12:05:00Z", t, now, "Coventry", () => 0), "Lovely, so that's now, from 10 Vecqueray Street to Coventry railway station, for 2. Have I got that right?");
  assertEquals(readBack("2026-12-11T12:05:00Z", { ...t, pax: 0, dropoff: "Birmingham New Street, Birmingham" }, now, "Coventry", () => 0.5),
    "Right then, that's now, from 10 Vecqueray Street to Birmingham New Street, Birmingham. How many of you, and is that all correct?");
  // every way of saying it asks how many when we don't know, and asks them to confirm
  for (const r of [0, 0.4, 0.99]) assert(/How many/.test(readBack("2026-12-11T12:05:00Z", { ...t, pax: 0 }, now, "", () => r)) && /\?$/.test(readBack("2026-12-11T12:05:00Z", t, now, "", () => r)));
});
