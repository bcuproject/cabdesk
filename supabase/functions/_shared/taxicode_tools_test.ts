// deno test supabase/functions/_shared/taxicode_tools_test.ts
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { docText, langsSave, londonTime, repeatTimes, taxYearOf, taxYearRange, ToolError } from "./taxicode_tools.ts";
import { inTime } from "./reminders.ts";
import { alertText } from "./taxicode_diary.ts";
import { chargerOf, metres, SHELTERS } from "./places.ts";

Deno.test("tax year runs 6 April to 5 April", () => {
  assertEquals(taxYearOf("2026-04-05"), 2025);
  assertEquals(taxYearOf("2026-04-06"), 2026);
  assertEquals(taxYearOf("2027-01-10"), 2026);
  assertEquals(taxYearRange(2026), { from: "2026-04-06", to: "2027-04-05" });
});

Deno.test("London clock time on a day, summer and winter", () => {
  assertEquals(londonTime("2026-07-01", "08:30").toISOString(), "2026-07-01T07:30:00.000Z");
  assertEquals(londonTime("2026-12-01", "08:30").toISOString(), "2026-12-01T08:30:00.000Z");
});

Deno.test("regulars repeat at the same London time", () => {
  const first = "2027-03-22T08:00:00.000Z";   // Monday 08:00 London (GMT)
  assertEquals(repeatTimes(first, "none", 4), [first]);
  const weekly = repeatTimes(first, "weekly", 3);
  assertEquals(weekly, [first, "2027-03-29T07:00:00.000Z", "2027-04-05T07:00:00.000Z"]);   // the clocks go forward on 28 March
  const wd = repeatTimes(first, "weekdays", 2);
  assertEquals(wd.length, 10);
  assertEquals(repeatTimes(first, "daily", 1).length, 7);
});

Deno.test("reminder wording", () => {
  const now = Date.parse("2026-12-15T10:00:00Z");
  assertEquals(inTime("2026-12-15T11:00:00Z", 60, now), "in 1 hour");
  assertEquals(inTime("2026-12-15T12:00:00Z", 120, now), "in 2 hours");
  assertEquals(inTime("2026-12-15T10:30:00Z", 30, now), "in 30 minutes");
  assertEquals(inTime("2026-12-16T10:00:00Z", 1440, now), "tomorrow");
  assertEquals(inTime("2026-12-15T10:45:00Z", undefined, now), "in 45 minutes");
});

Deno.test("document alert wording", () => {
  const t = docText("insurance_expiry", "2099-01-01", 30);
  assertEquals(t.title.startsWith("Insurance runs out in "), true);
  assertEquals(docText("mot_expiry", "2000-01-01", 0).title.startsWith("MOT ran out on"), true);
});

Deno.test("rapid and taxi chargers from OpenStreetMap tags", () => {
  assertEquals(chargerOf({ "socket:type2_combo": "2", "socket:type2_combo:output": "50 kW", operator: "Shell Recharge" }).rapid, true);
  assertEquals(chargerOf({ "socket:type2": "2", "socket:type2:output": "7 kW" }).rapid, false);
  assertEquals(chargerOf({ "socket:type2_combo": "1", name: "Taxi rapid charge point" }).taxi, true);
  assertEquals(chargerOf({ "socket:type2_combo": "1", taxi: "designated" }).taxi, true);
  assertEquals(chargerOf({ "socket:chademo": "no", "socket:type2": "1" }).rapid, false);
  assertEquals(chargerOf({ "socket:type2_combo": "1", "socket:type2_combo:output": "150 kW" }).kw, 150);
});

Deno.test("13 shelters, all in central London", () => {
  assertEquals(SHELTERS.length, 13);
  for (const s of SHELTERS) assertEquals(metres(51.507, -0.128, s.lat, s.lng) < 8000, true);
});

Deno.test("cab upkeep alerts say due, not run out (071)", () => {
  const day = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toLocaleDateString("en-CA", { timeZone: "Europe/London" }); };
  assertEquals(docText("service_due", day(7), 7).title, "Cab service is due in 7 days");
  assertEquals(docText("tax_due", day(0), 0).title, "Road tax is due today");
  assertEquals(docText("mot_expiry", day(1), 1).title, "MOT runs out tomorrow");
});

Deno.test("languages (080): ticks go to the database, and only its own words come back as an error", async () => {
  const sent: unknown[] = [];
  const admin = (error: unknown) => ({ rpc: (fn: string, a: unknown) => { sent.push([fn, a]); return Promise.resolve({ error }); } }) as any;
  await langsSave(admin(null), "K7PX", [" Polish ", "Urdu"]);
  assertEquals(sent[0], ["taxicode_set_langs", { p_code: "K7PX", p_langs: ["Polish", "Urdu"] }]);
  await assertRejects(() => langsSave(admin({ code: "P0001", message: "Up to 9 languages besides English" }), "K7PX", []), ToolError, "Up to 9");
  await assertRejects(() => langsSave(admin(null), "K7PX", "Polish"), ToolError);
  const e = await langsSave(admin({ code: "XX000", message: "secret detail" }), "K7PX", []).catch((x) => x);
  assertEquals(e instanceof ToolError, false);
});

Deno.test("alerts that wait on TaxiCode say the same as TaxiDesk's own", () => {
  const job = { id: "j1", was: "booked", pickup_at: "2027-07-01T08:30:00Z", pickup: "Savoy", passenger: "Pat" };
  assertEquals(alertText("remind", { ...job, mins: 60, flight: "BA117", dropoff: "Kew", pickup_at: new Date(Date.now() + 3600000).toISOString() })?.body, "Pat (✈️ BA117)\nSavoy\nto Kew");
  assertEquals(alertText("cover_asked", { ...job, name: "Ann A.", asked: 2, price_pence: 6000 })?.body.replace(",", ""), "Thu 1 Jul 09:30\nSavoy\n£60.00\nFirst to say yes gets it (Diary).");
  assertEquals(alertText("cover_none", { ...job, was: "asked" })?.title, "Nobody could cover Pat's 09:30 trip");
  assertEquals(alertText("cover_taken", { ...job, name: "Bob B." })?.title, "🤝 Bob B. took your 09:30 job");
  assertEquals(alertText("cover_lost", job)?.title, "⚠️ The driver who took it can't do your 09:30 job after all");
  assertEquals(alertText("saved", {})?.body, "They can now ask you for bookings.");
  assertEquals(alertText("something new", {}), null);
});
