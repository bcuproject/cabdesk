import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import { officeJob, pastJobs, span } from "./history.ts";

const booking = { ref: "A1", pickup: "Bank", dropoff: "Kew", pickup_at: "2026-12-01T10:00:00Z", vip: false, is_test: false }, cab = { id: "c1", driver_pay_pence: 4200, outcome: null, bookings: booking };
Deno.test("a VIP job says nothing about where", () => {
  assertEquals(officeJob(cab, "Test Cabs"), { kind: "office", id: "c1", at: booking.pickup_at, firm: "Test Cabs", ref: "A1", vip: false, pickup: "Bank", dropoff: "Kew", pence: 4200, outcome: null });
  const v = officeJob({ ...cab, driver_pay_pence: 0, bookings: { ...booking, vip: true } }, "");
  assertEquals([v.pickup, v.dropoff, v.pence], [null, null, null]);
});
Deno.test("a month at most", () => {
  assertThrows(() => span({ from: "2026-01-01T00:00:00Z", to: "2026-03-01T00:00:00Z" })); assertThrows(() => span({ from: "x", to: "y" })); assertThrows(() => span({ from: "2026-01-02T00:00:00Z", to: "2026-01-01T00:00:00Z" }));
});
const P = { from: "2026-11-28T12:00:00Z", to: "2026-12-29T12:00:00Z" };
function fake(rows: Record<string, unknown[]>) {   // every filter is kept, to see that it asks only for this driver at this firm
  const asked: unknown[][] = [];
  const from = (table: string) => { const q: Record<string, unknown> = { then: (ok: (v: unknown) => void) => ok({ data: rows[table] ?? [], error: null }) }; for (const f of ["select", "eq", "gte", "lt", "order", "limit"]) q[f] = (...a: unknown[]) => { asked.push([table, f, ...a]); return q; }; return q; };
  // deno-lint-ignore no-explicit-any
  return { admin: { from } as any, asked };
}
Deno.test("only this driver's rows at each firm, and own bookings from TaxiCode when it keeps them", async () => {
  const { admin, asked } = fake({ booking_cabs: [cab] });
  const there = () => Promise.resolve({ days: [], items: [{ item: "own:o1", kind: "own", at: "2026-12-02T10:00:00Z", pence: 3000 }, { item: "own:o2", kind: "own", at: "2026-11-28T09:00:00Z" }, { item: "job:c1", kind: "firm", at: "2026-12-01T10:00:00Z" }] });
  const r = await pastJobs(admin, [{ company_id: "f1", driver_id: "d1", firm: "Test Cabs" }], P, { code: "AAAA", there });
  assertEquals(r.jobs.map((j) => j.id), ["c1", "o1"]);
  for (const want of [["company_id", "f1"], ["driver_id", "d1"], ["status", "done"]]) assertEquals(asked.some((a) => a[1] === "eq" && a[2] === want[0] && a[3] === want[1]), true);
});
Deno.test("TaxiCode not answering: the rest is still there, and it says so", async () => {
  const r = await pastJobs(fake({ booking_cabs: [cab] }).admin, [{ company_id: "f1", driver_id: "d1" }], P, { code: "AAAA", there: () => Promise.reject(new Error("no")) });
  assertEquals([r.jobs.length, r.own_missing], [1, true]);
});
