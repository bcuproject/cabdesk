import { assert, assertEquals } from "jsr:@std/assert";
import { lead, leaveText, plan, rough, setOff } from "./leave.ts";
import { startAgain } from "./traffic.ts";

const T = Date.parse("2027-01-10T19:00:00Z"), at = (m: number) => new Date(T + m * 60000).toISOString();
Deno.test("30 minutes before, or the drive and 10 to spare", () => { assertEquals([null, 0, 12, 20, 21, 50].map(lead), [30, 30, 30, 30, 31, 60]); });
Deno.test("never later than that, with a check every 5 minutes, and only a few checks", () => {
  for (const drive of [null, 10, 42, 95]) for (let off = 0; off < 5; off++) {
    let m = off, n = 0, next = 0;
    for (;; m += 5) { if (m < next) continue; n++; const p = plan(at(180), drive, T + m * 60000); if (p.tell) break; next = (Date.parse(p.next) - T) / 60000; }
    const before = 180 - m; assert(before >= lead(drive) && before < lead(drive) + 5, `${drive}: told ${before} before`); assert(n <= 8, `${n} checks`);
  }
});
Deno.test("a rough drive", () => { assertEquals(rough({ lat: 51.5, lng: -0.1 }, { lat: 51.5, lng: -0.1 }), 0); const far = rough({ lat: 51.5, lng: -0.12 }, { lat: 52.4, lng: -1.51 }); assert(far > 120 && far < 220, String(far)); });
Deno.test("the words", () => {
  const j = { pickup_at: at(30), pickup: "1 High Street", vip: false };
  assertEquals(leaveText(j, 12, T), { title: "Job in 30 minutes, at 19:30", body: "About 12 min drive\n1 High Street" });
  assertEquals(leaveText({ ...j, pickup_at: at(52) }, 42, T), { title: "Time to set off: job at 19:52", body: "About 42 min drive\n1 High Street" });
  assertEquals(leaveText({ ...j, vip: true }, null, T).body, "Tap to see it.");
});
Deno.test("the jobs: a firm's, a linked system's, one started early, one that has gone, and no TomTom", async () => {
  const real = globalThis.fetch, now = Date.now(), m = (x: number) => new Date(now + x * 60000).toISOString(), set: Record<string, unknown>[] = [], err = console.error; console.error = () => {}; startAgain();
  const base = { company_id: "c", driver_id: "d", code: "K7PX", line: null, pickup: "1 High Street", vip: false, ref: "J1", firm: "F", pickup_lat: null, pickup_lng: null, lat: 51.5, lng: -0.1 };
  const jobs = [{ ...base, kind: "firm", id: "near", pickup_at: m(33), pickup_lat: 51.51, pickup_lng: -0.1 }, { ...base, kind: "firm", id: "wait", pickup_at: m(100) }, { ...base, kind: "line", id: "far", line: "l-far", pickup_at: m(70) },
    { ...base, kind: "line", id: "early", line: "l-early", pickup_at: m(40) }, { ...base, kind: "line", id: "gone", line: "l-gone", pickup_at: m(33) }, { ...base, kind: "line", id: "going", line: "l-going", pickup_at: m(33) }];
  const gd: Record<string, unknown> = { "l-far": { status: "allocated", pickup_at: m(69), pickup_lat: 51.9, pickup_lng: -0.5 }, "l-early": { status: "allocated", pickup_at: m(900) }, "l-going": { status: "allocated", on_way: true, pickup_at: m(33) } };
  globalThis.fetch = ((_: string, o: RequestInit) => { const j = gd[JSON.parse(String(o.body)).line]; return Promise.resolve(new Response(JSON.stringify(j ? { ok: true, job: j } : { ok: false }), { status: j ? 200 : 404 })); }) as typeof fetch;
  const none = { eq: () => none, then: (ok: (x: unknown) => void) => ok({ data: [] }) };
  // deno-lint-ignore no-explicit-any
  const admin = { rpc: (f: string, p: Record<string, unknown>) => { if (f === "leave_set") set.push(p); return Promise.resolve({ data: f === "leave_due" ? jobs : f === "leave_set" ? p.p_tell : [], error: null }); }, from: () => ({ select: () => none }) } as any;
  try {
    assertEquals(await setOff(admin), { due: 2, told: 2 });
    const got = (id: string) => set.find((x) => x.p_id === id);
    assertEquals(["near", "wait", "far", "early"].map((id) => got(id)?.p_tell), [true, false, true, false]);
    assertEquals([got("near")!.p_drive, got("wait")!.p_drive, got("gone"), got("going")], [4, null, undefined, undefined]);
    assertEquals(got("far")!.p_pickup, m(69));
  } finally { globalThis.fetch = real; console.error = err; }
});
