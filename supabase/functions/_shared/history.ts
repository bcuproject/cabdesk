// The driver's finished bookings between two times, for History in the driver app (web/driver-past.js): the office jobs they did, at each firm they
// drive for now, and with a TaxiCode their own bookings. No passenger's name or number, no notes, and nothing about where for a VIP job.
// General Dispatcher's aren't here: the app asks it directly, as for the job inbox.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type EarnReport, ToolError } from "./taxicode_tools.ts";

export interface PastJob { kind: "office" | "own"; id: string; at: string; firm?: string; ref?: string; pickup?: string | null; dropoff?: string | null; vip?: boolean; pence: number | null; outcome?: string | null }
interface Firm { company_id: string; driver_id: string; firm?: string }
const MOST = 32 * 86400000, londonDay = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Europe/London" });

/** From and to as times, a month apart at most. */
export function span(p: Record<string, unknown>) {
  const from = Date.parse(String(p.from ?? "")), to = Date.parse(String(p.to ?? ""));
  if (!(from < to && to - from <= MOST) || from < Date.parse("2020-01-01") || to > Date.parse("2100-01-01")) throw new ToolError("Pick the dates.");
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}
// deno-lint-ignore no-explicit-any
export function officeJob(c: any, firm: string): PastJob {
  const b = c.bookings, vip = b.vip === true;
  return { kind: "office", id: c.id, at: b.pickup_at, firm, ref: b.ref, vip, pickup: vip ? null : b.pickup, dropoff: vip ? null : b.dropoff, pence: c.driver_pay_pence || null, outcome: c.outcome ?? null };
}

/** own: whose bookings of their own to add. there: TaxiCode keeps them (096), and its report has when and how much, not where. */
export async function pastJobs(admin: SupabaseClient, firms: Firm[], p: Record<string, unknown>, own?: { code: string; there?: EarnReport }) {
  const { from, to } = span(p);
  const office = await Promise.all(firms.map(async (f) => {
    const { data, error } = await admin.from("booking_cabs").select("id, driver_pay_pence, outcome, done_at, bookings!inner(ref, pickup, dropoff, pickup_at, vip, is_test)")
      .eq("company_id", f.company_id).eq("driver_id", f.driver_id).eq("status", "done").eq("bookings.is_test", false).gte("done_at", from).lt("done_at", to).order("done_at", { ascending: false }).limit(1000);
    if (error) throw error;
    return (data ?? []).map((c) => officeJob(c, f.firm ?? ""));
  }));
  const jobs: PastJob[] = office.flat(); let own_missing = false;
  if (own?.there) {
    try {
      const r = await own.there(londonDay(Date.parse(from)), londonDay(Date.parse(to)), true), inside = (t: string) => Date.parse(t) >= Date.parse(from) && Date.parse(t) < Date.parse(to);
      for (const i of (r.items ?? []) as { item: string; kind: string; at: string; pence?: number }[]) if (i.kind === "own" && inside(i.at)) jobs.push({ kind: "own", id: i.item.slice(4), at: i.at, pence: i.pence ?? null });
    } catch (e) { console.error("history: own bookings:", (e as Error)?.message); own_missing = true; }
  } else if (own) {
    const { data, error } = await admin.from("taxicode_diary").select("id, pickup_at, pickup, dropoff, price_pence").eq("code", own.code).eq("status", "done").gte("pickup_at", from).lt("pickup_at", to).order("pickup_at", { ascending: false }).limit(1000);
    if (error) throw error;
    for (const o of data ?? []) jobs.push({ kind: "own", id: o.id, at: o.pickup_at, pickup: o.pickup, dropoff: o.dropoff, pence: o.price_pence });
  }
  return { jobs, ...(own_missing ? { own_missing } : {}) };
}
