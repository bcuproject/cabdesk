// deno test --allow-env supabase/functions/_shared/flight_follow_test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { bookedText, bookingsSince, followText, shouldMessage, type Suggestion } from "./flight_follow.ts";
import { newCode, withMarker } from "./flightsearch.ts";

const now = new Date("2026-12-09T12:00:00Z");
const s = (o: Partial<Suggestion> = {}): Suggestion => ({
  id: "1", company_id: "c", wa_id: "447700900321", code: "wa0123456789abcd", to_name: "Italy", fly_date: "2026-12-20",
  airport: "Stansted Airport", draft: null, sent_at: "2026-12-09T09:00:00Z", booked_at: null, told_booked_at: null, followed_up_at: null, ...o,
});
const wrote = (iso: string) => ({ lastInbound: iso, cabAsked: false });

Deno.test("links carry the chat's code as marker.subid", () => {
  const code = newCode();
  assertEquals(/^wa[0-9a-f]{14}$/.test(code), true);
  assertEquals(withMarker("/search/LON2012ROM1", "12345", code), `https://www.aviasales.com/search/LON2012ROM1?marker=12345.${code}`);
  assertEquals(withMarker("/search/LON2012ROM1", "12345", "bad code!"), "https://www.aviasales.com/search/LON2012ROM1?marker=12345");
});

Deno.test("booked: tell them once, unless they've already asked for a cab or the window has shut", () => {
  const b = s({ booked_at: now.toISOString() });
  assertEquals(shouldMessage("booked", b, wrote("2026-12-09T08:59:00Z"), now), true);
  assertEquals(shouldMessage("booked", b, { lastInbound: "2026-12-09T08:59:00Z", cabAsked: true }, now), false);
  assertEquals(shouldMessage("booked", b, wrote("2026-12-08T08:00:00Z"), now), false);           // over 24 hours
  assertEquals(shouldMessage("booked", s({ told_booked_at: now.toISOString() }), wrote("2026-12-09T08:59:00Z"), now), false);
});

Deno.test("follow-up: after 2 hours, only if not booked and they haven't written since", () => {
  assertEquals(shouldMessage("follow", s(), wrote("2026-12-09T08:59:00Z"), now), true);
  assertEquals(shouldMessage("follow", s({ sent_at: "2026-12-09T10:30:00Z" }), wrote("2026-12-09T10:29:00Z"), now), false);   // too soon
  assertEquals(shouldMessage("follow", s(), wrote("2026-12-09T10:00:00Z"), now), false);           // wrote since
  assertEquals(shouldMessage("follow", s({ booked_at: now.toISOString() }), wrote("2026-12-09T08:59:00Z"), now), false);
  assertEquals(shouldMessage("follow", s({ followed_up_at: now.toISOString() }), wrote("2026-12-09T08:59:00Z"), now), false);
});

Deno.test("the messages", () => {
  assertEquals(bookedText(s()), "✈️ Looks like you've booked your flight to Italy on Sun 20 Dec, have a great trip!\n\n🚕 Want a cab to Stansted Airport? Just tell me where to pick you up and your flight time, and I'll sort it.");
  assertEquals(followText(s({ airport: null })).startsWith("Did you get your flight to Italy sorted?\n\n🚕 If you'd like a cab to the airport on Sun 20 Dec"), true);
});

Deno.test("Travelpayouts bookings: our codes, with or without the dot, cancelled ones ignored", async () => {
  Deno.env.set("TRAVELPAYOUTS_TOKEN", "t");
  let body: any = null;
  const f = (async (_u: string, init: RequestInit) => {
    body = JSON.parse(String(init.body));
    return Response.json({ results: [
      { action_id: "a1", sub_id: ".wa0123456789abcd", state: "processing" },
      { action_id: "a2", sub_id: "wa1111111111aaaa", state: "paid" },
      { action_id: "a3", sub_id: "wa2222222222bbbb", state: "canceled" },
      { action_id: "a4", sub_id: "website_banner", state: "paid" },
    ] });
  }) as typeof fetch;
  const got = await bookingsSince("2026-12-06", f);
  assertEquals([...got.entries()], [["wa0123456789abcd", "a1"], ["wa1111111111aaaa", "a2"]]);
  assertEquals(body.filters[1], { field: "date", op: "ge", value: "2026-12-06" });
});
