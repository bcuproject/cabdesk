// deno test supabase/functions/_shared/airport_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { airportOf, driveMinutes, hhmm, judgePickup, longHaulFromTimes, noticeProblem, planPickup, rules, terminalOf } from "./airport.ts";
import { decide, type Watch } from "./flight_watch.ts";
import { nextStep, type Reading } from "./reader.ts";

const MUSWELL_HILL = { lat: 51.5906, lng: -0.1436 };   // N10
const R = rules({});

Deno.test("defaults: no minimum notice, 2 and 3 hours at the airport, 15 minutes spare", () => {
  assertEquals(R, { noticeMin: 0, shortH: 2, longH: 3, marginMin: 15, closeShortMin: 45, closeLongMin: 60, alerts: true, movePickup: true, tellCustomer: false });
  assertEquals(rules({ min_notice_minutes: "60", airport_long_hours: 99, flight_move_pickup: false }).noticeMin, 60);
  assertEquals(rules({ airport_long_hours: 99 }).longH, 8);
});

Deno.test("airports and terminals are recognised", () => {
  assertEquals(airportOf("Heathrow Airport Terminal 5, TW6 2GA"), "LHR");
  assertEquals(airportOf("Gatwick North"), "LGW");
  assertEquals(airportOf("52 David Road"), "");
  assertEquals(terminalOf("Heathrow Terminal 5"), "5");
  assertEquals(terminalOf("Heathrow T3"), "3");
});

Deno.test("the drive is slower in the weekday rush hour than at night", () => {
  const rush = driveMinutes(20, Date.parse("2026-12-10T08:00:00Z"));    // Thursday 8am
  const night = driveMinutes(20, Date.parse("2026-12-10T23:30:00Z"));
  assert(rush > 70 && rush < 100, `rush ${rush}`);
  assert(night > 35 && night < 55, `night ${night}`);
});

Deno.test("long-haul flight from Heathrow at 10:30: there by 07:30, pickup before 06:15", () => {
  const p = planPickup({ route: [MUSWELL_HILL], airport: "LHR", terminal: "5", dep_at: "2026-12-10T10:30:00Z", long_haul: true, flight: "BA117" }, R)!;
  assertEquals(hhmm(p.arrive_by), "07:30");
  assertEquals(p.checkin_min, 180);
  assert(p.pickup_at <= "2026-12-10T06:15:00.000Z" && p.pickup_at >= "2026-12-10T05:45:00.000Z", p.pickup_at);
  assertEquals(new Date(p.pickup_at).getUTCMinutes() % 5, 0);
  assert(p.text.startsWith("Flight BA117 leaves Heathrow T5 at 10:30. To be there by 07:30 (3 hours before, long-haul)"), p.text);
  assertEquals(p.assumed, false);
});

Deno.test("not known if long-haul: Europe is assumed (2 hours) and flagged", () => {
  const p = planPickup({ route: [MUSWELL_HILL], airport: "LGW", dep_at: "2026-12-10T10:30:00Z", long_haul: null }, R)!;
  assertEquals(hhmm(p.arrive_by), "08:30");
  assertEquals(p.assumed, true);
});

Deno.test("long-haul from the timetable: more than 4½ hours", () => {
  assertEquals(longHaulFromTimes("2026-12-10T10:30:00Z", "2026-12-10T18:30:00Z"), true);
  assertEquals(longHaulFromTimes("2026-12-10T10:30:00Z", "2026-12-10T12:45:00Z"), false);
  assertEquals(longHaulFromTimes(undefined, "2026-12-10T12:45:00Z"), null);
});

Deno.test("minimum notice: too soon gets the earliest time; ok otherwise", () => {
  const now = new Date("2026-12-09T08:02:00Z");
  assertEquals(noticeProblem("2026-12-09T08:30:00Z", { noticeMin: 0 }, now), null);
  const bad = noticeProblem("2026-12-09T08:30:00Z", { noticeMin: 60 }, now)!;
  assertEquals(bad.earliest, "2026-12-09T09:05:00.000Z");
  assertEquals(bad.text, "We need at least 1 hour's notice, so the earliest pickup is 09:05 today.");
  assertEquals(noticeProblem("2026-12-09T09:00:00Z", { noticeMin: 60 }, now), null);   // 5 minutes' grace
});

const reading = (trip: Partial<Reading["trip"]>): Reading => ({
  kind: "booking", question: "", job_ref: "", summary: "", reply: "", flight_search: null,
  trip: { pickup: "N10 1AA", dropoff: "Heathrow", vias: [], date: "", time: "", asap: false, pax: 1, bags: 0, flight: "", name: "", notes: "", postcodes: { pickup: "", dropoff: "", vias: [] }, ...trip },
});
Deno.test("WhatsApp: ASAP waits for the firm's notice; a time too soon is asked again", () => {
  const now = new Date("2026-12-09T08:02:00Z");
  assertEquals(nextStep(reading({ asap: true }), now, 0), { pickupAt: "2026-12-09T08:05:00.000Z" });
  assertEquals(nextStep(reading({ asap: true }), now, 30), { pickupAt: "2026-12-09T08:35:00.000Z" });
  const s = nextStep(reading({ date: "2026-12-09", time: "08:20" }), now, 60) as { ask: string };
  assertEquals(s.ask, "Sorry, we need at least 1 hour's notice, so the earliest pickup is 09:05 today. Would that work, or would you like a later time?");
});

// ---------- flight delays ----------
const live = (o: Record<string, string>) => ({ flight: "BA553", status: "Expected", sched_arr: "2026-12-09T15:00:00Z", ...o });
const now = new Date("2026-12-09T12:00:00Z");
Deno.test("delay: first look on time, then 45 min late moves the pickup 45 min", () => {
  const a = decide(null, "2026-12-09T15:30:00Z", live({ est_arr: "2026-12-09T15:05:00Z" }), true, now);
  assertEquals(a.move, null);
  const b = decide(a.watch, "2026-12-09T15:30:00Z", live({ est_arr: "2026-12-09T15:45:00Z" }), true, now);
  assertEquals(b.move, { from: "2026-12-09T15:30:00Z", to: "2026-12-09T16:15:00.000Z", late_min: 45 });
  // a few more minutes: not worth another message
  const c = decide(b.watch, "2026-12-09T16:15:00.000Z", live({ est_arr: "2026-12-09T15:52:00Z" }), true, now);
  assertEquals(c.move, null);
});

Deno.test("delay: the office changed the pickup by hand, so we start again from theirs", () => {
  const a = decide(null, "2026-12-09T15:30:00Z", live({ est_arr: "2026-12-09T15:00:00Z" }), true, now);
  const b = decide(a.watch, "2026-12-09T16:00:00Z", live({ est_arr: "2026-12-09T15:10:00Z" }), true, now);
  assertEquals(b.move, null);
  assertEquals(b.watch.first_pickup, "2026-12-09T16:00:00Z");
});

Deno.test("delay: moving switched off still tells, but keeps the time", () => {
  const b = decide(null, "2026-12-09T15:30:00Z", live({ est_arr: "2026-12-09T16:00:00Z" }), false, now);
  assertEquals(b.move, { from: "2026-12-09T15:30:00Z", to: "2026-12-09T15:30:00Z", late_min: 60 });
});

Deno.test("delay: cancelled and landed are each told once", () => {
  const a = decide(null, "2026-12-09T15:30:00Z", live({ status: "Canceled" }), true, now);
  assertEquals(a.event, "cancelled");
  const w: Watch = { ...a.watch, told: ["cancelled"] };
  assertEquals(decide(w, "2026-12-09T15:30:00Z", live({ status: "Canceled" }), true, now).event, "");
  const l = decide(null, "2026-12-09T15:30:00Z", live({ status: "Arrived", actual_arr: "2026-12-09T14:58:00Z" }), true, now);
  assertEquals(l.event, "landed");
});

Deno.test("the time they picked: in good time, tight, or after check-in closes", () => {
  const p = planPickup({ route: [MUSWELL_HILL], airport: "LHR", terminal: "5", dep_at: "2026-12-10T10:30:00Z", long_haul: true, flight: "BA117" }, R)!;
  assertEquals(p.close_min, 60);
  assertEquals(judgePickup(p, p.pickup_at)!.level, "ok");
  const tight = judgePickup(p, "2026-12-10T07:15:00Z")!;     // there around 08:30: 2 hours before, check-in still open
  assertEquals(tight.level, "tight");
  assert(tight.text.startsWith("Leaving at 07:15, you'd get to Heathrow about "), tight.text);
  const late = judgePickup(p, "2026-12-10T08:45:00Z")!;      // rush hour: there after 09:30, when check-in closes
  assertEquals(late.level, "late");
  assertEquals(hhmm(late.close_at), "09:30");
  assert(late.text.startsWith("You may miss check-in: leaving at 08:45"), late.text);
  assert(late.text.endsWith(`We'd suggest pickup at ${hhmm(p.pickup_at)}.`), late.text);
});
