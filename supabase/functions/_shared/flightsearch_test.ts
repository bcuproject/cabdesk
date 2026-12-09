// deno test --allow-env supabase/functions/_shared/flightsearch_test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { cleanAsk, flightText, pickFlights, searchPath, suggestFlights, withMarker } from "./flightsearch.ts";
import { clean } from "./reader.ts";

// rows shaped like Travelpayouts' prices_for_dates answer (made up, so no network)
const ROWS: Record<string, any[]> = {
  "LON-ROM": [
    { origin: "LON", destination: "ROM", origin_airport: "STN", destination_airport: "CIA", price: 39, airline: "FR", flight_number: "1234",
      departure_at: "2026-12-20T06:30:00+00:00", transfers: 0, duration_to: 145, link: "/search/LON2012ROM1?t=FR1&expected_price_uuid=x" },
    { origin: "LON", destination: "ROM", origin_airport: "LGW", destination_airport: "FCO", price: 61, airline: "U2", flight_number: "8101",
      departure_at: "2026-12-20T07:05:00+00:00", transfers: 0, duration_to: 150, link: "/search/LON2012ROM1?t=U21" },
  ],
  "LON-MIL": [
    { origin: "LON", destination: "MIL", origin_airport: "LHR", destination_airport: "LIN", price: 48, airline: "BA", flight_number: "570",
      departure_at: "2026-12-20T08:10:00+00:00", transfers: 0, duration_to: 115, link: "/search/LON2012MIL1?t=BA1" },
    { origin: "LON", destination: "MIL", origin_airport: "LHR", destination_airport: "LIN", price: 48, airline: "BA", flight_number: "570",
      departure_at: "2026-12-20T08:10:00+00:00", transfers: 0, duration_to: 115, link: "/search/LON2012MIL1?t=BA1" },
  ],
};
const calls: string[] = [];
const fakeFetch = (async (url: string | URL) => {
  const u = new URL(String(url));
  calls.push(u.pathname + u.search);
  if (u.pathname.includes("prices_for_dates")) {
    return Response.json({ success: true, data: ROWS[`${u.searchParams.get("origin")}-${u.searchParams.get("destination")}`] ?? [], error: null });
  }
  return new Response("[]", { status: 404 });       // name lists: not reachable in the test
}) as typeof fetch;

Deno.test("what Claude sends is tidied", () => {
  assertEquals(cleanAsk({ from: [], to: ["rom", "MIL", "nope", "ROM"], to_name: "Italy", date: "2026-12-20", return_date: "20th", direct: "yes", adults: 40 }),
    { from: ["LON"], to: ["ROM", "MIL"], to_name: "Italy", date: "2026-12-20", return_date: "", direct: false, adults: 9 });
  assertEquals(cleanAsk({ to: [] }), null);
  assertEquals(cleanAsk({ to: ["AGP"] }, "BHX")?.from, ["BHX"]);
});

Deno.test("links: Aviasales only, with the marker", () => {
  assertEquals(searchPath("LON", "ROM", "2026-12-20", "", 1), "/search/LON2012ROM1");
  assertEquals(searchPath("LON", "ROM", "2026-12-20", "2026-12-27", 2), "/search/LON2012ROM27122");
  assertEquals(withMarker("/search/LON2012ROM1?t=FR1", "12345"), "https://www.aviasales.com/search/LON2012ROM1?t=FR1&marker=12345");
  assertEquals(withMarker("https://evil.example/x", "12345"), "https://www.aviasales.com/");
});

Deno.test("cheapest first, the same flight once", () => {
  const f = pickFlights([...ROWS["LON-ROM"], ...ROWS["LON-MIL"]]);
  assertEquals(f.map((x) => `${x.airline}${x.flight_number} £${x.price}`), ["FR1234 £39", "BA570 £48", "U28101 £61"]);
});

Deno.test("Italy on the 20th: options, links and the cab offer", async () => {
  Deno.env.set("TRAVELPAYOUTS_TOKEN", "t"); Deno.env.set("TRAVELPAYOUTS_MARKER", "12345"); Deno.env.delete("TRAVELPAYOUTS_TRS");
  const a = cleanAsk({ from: ["LON"], to: ["ROM", "MIL"], to_name: "Italy", date: "2026-12-20", return_date: "", direct: false, adults: 1 })!;
  const out = await suggestFlights(a, fakeFetch);
  console.log("\n" + out.text + "\n");
  assertEquals(out.airport, "Stansted");
  assertEquals(out.text.includes("*1. Ryanair FR1234*\nStansted (STN) → Rome Ciampino (CIA)\nDeparts Sun 20 Dec 06:30, 2h 25m, direct\nFrom *£39* per person"), true);
  assertEquals(out.text.includes("Book: https://www.aviasales.com/search/LON2012ROM1?t=FR1&expected_price_uuid=x&marker=12345"), true);
  assertEquals(out.text.includes("Need a cab to the airport?"), true);
  assertEquals(calls.filter((c) => c.includes("prices_for_dates")).length, 2);
  assertEquals(calls.some((c) => c.includes("currency=gbp") && c.includes("one_way=true")), true);
});

Deno.test("no prices: a search link instead", () => {
  const a = cleanAsk({ to: ["TCI"], to_name: "Tenerife", date: "2026-12-24" })!;
  const out = flightText(a, [], [], "https://www.aviasales.com/search/LON2412TCI1?marker=1");
  assertEquals(out.text.startsWith("I couldn't find recent prices for flights to Tenerife on Thu 24 Dec."), true);
});

Deno.test("the reader keeps a flight question, and only for kind flight", () => {
  const r = clean({ kind: "flight", trip: {}, flight_search: { from: ["LON"], to: ["ROM"], to_name: "Rome", date: "2026-12-20", return_date: "", direct: false, adults: 2 }, question: "" })!;
  assertEquals([r.kind, r.flight_search?.to, r.flight_search?.adults], ["flight", ["ROM"], 2]);
  assertEquals(clean({ kind: "booking", trip: {}, flight_search: { to: ["ROM"] } })!.flight_search, null);
});
