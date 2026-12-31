// Is the driver free at the time somebody asks for? (108) Their own bookings (on TaxiCode while that is followed), their firms' jobs, and time off they've booked.
// Two jobs are in each other's way when the pickups are less than an hour apart, or a firm's own Settings time. General Dispatcher's street jobs aren't in a diary.
//   fits         → for the driver: free, or what's in the way, or null when the diary couldn't be checked
//   fitLine      → the same in words, for an alert on the driver's phone
//   autoWords    → the automatic reply to a private message, for a driver who has switched it on. Never what's in the way
//   autoBookings → the same for requests waiting on the driver's page (cab.html)
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { asTaxiDesk, following } from "./taxicode_server.ts";

const HOUR = 3600000;
export interface Fit { at: string; free: boolean | null; why?: "job" | "away"; job_at?: string }
interface Own { id: string; pickup_at: string; out?: boolean }   // out: other drivers are being asked instead, so it isn't in the way

/** The driver's own bookings between two times. Null: TaxiCode didn't say. */
async function ownBusy(admin: SupabaseClient, code: string, from: number, to: number): Promise<Own[] | null> {
  const between = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
  try {
    if (await following(admin)) return (await asTaxiDesk({ action: "system_busy", code, ...between }, 4000)).busy;
    const { data, error } = await admin.from("taxicode_diary").select("id,status,pickup_at,pass_was").eq("code", code).in("status", ["booked", "passing"]).gte("pickup_at", between.from).lte("pickup_at", between.to).limit(500);
    if (error) throw error;
    return ownOf(data);
  } catch (e) { console.error("diary not checked:", (e as Error)?.message); return null; }
}
/** From a list of the driver's bookings, as the app has it */
export const ownOf = (list: { id: string; status: string; pickup_at: string; pass_was?: string | null }[]): Own[] =>
  list.filter((o) => o.status === "booked" || o.status === "passing").map((o) => ({ id: o.id, pickup_at: o.pickup_at, out: o.status === "passing" && o.pass_was === "asked" }));

/** One answer for each time, in the same order. own: their bookings when the caller has them already. */
export async function fits(admin: SupabaseClient, code: string, times: string[], own?: Own[] | null): Promise<Fit[]> {
  if (!times.length) return [];
  const at = times.map((t) => Date.parse(t));
  const [mine, firm] = await Promise.all([own === undefined ? ownBusy(admin, code, Math.min(...at) - HOUR, Math.max(...at) + HOUR) : own, admin.rpc("taxicode_firm_busy", { p_code: code, p_times: times })]);
  if (firm.error) console.error("diary not checked:", firm.error.message);
  return times.map((t, i) => {
    const job = (mine ?? []).filter((o) => !o.out).map((o) => o.pickup_at).concat(firm.data?.[i]?.job ?? []).map((p) => [Math.abs(Date.parse(p) - at[i]), p] as const)
      .filter(([gap, p]) => gap < HOUR || p === firm.data?.[i]?.job).sort((a, b) => a[0] - b[0])[0];
    if (job) return { at: t, free: false, why: "job", job_at: new Date(job[1]).toISOString() };
    if (firm.data?.[i]?.away) return { at: t, free: false, why: "away" };
    return { at: t, free: mine && !firm.error ? true : null };   // half checked isn't free
  });
}

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });
const dayTime = (iso: string) => `${new Date(iso).toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long" }).replace(",", "")} at ${hhmm(iso)}`;
export const fitLine = (f?: Fit) => !f || f.free === null ? "" : f.free ? "Your diary is free then." : f.why === "away" ? "⚠️ You've booked time off then." : `⚠️ You already have a job at ${hhmm(f.job_at!)}.`;

const first = (name: unknown) => String(name ?? "").trim().replace(/^(mr|mrs|ms|miss|dr|mx)\.?\s+(?=\S)/i, "").split(/\s+/)[0] || "your driver";
/** Null: nothing to say, because the diary couldn't be checked. */
export function autoWords(name: unknown, f: Fit): string | null {
  if (f.free === null) return null; const n = first(name);
  return f.free ? `Automatic reply: ${n} looks free on ${dayTime(f.at)}. This isn't a booking yet: ${n} still has to say yes.`
    : `Automatic reply: sorry, ${n} isn't available on ${dayTime(f.at)}. You can ask about another time, or wait for ${n} to answer.`;
}

/** Adds auto: "free" | "busy" to the requests still waiting, when the driver has automatic replies on. One the driver is finding cover for is left alone. */
export async function autoBookings<T extends Record<string, unknown>>(admin: SupabaseClient, code: string, list: T[]): Promise<(T & { auto?: string })[]> {
  const asked = list.filter((b) => b.status === "asked" && Date.parse(String(b.pickup_at)) > Date.now());
  if (!asked.length) return list;
  const { data: t } = await admin.from("taxicodes").select("auto_reply").eq("code", code).maybeSingle();   // an error, before 108, means no
  if (t?.auto_reply !== true) return list;
  const at = asked.map((b) => Date.parse(String(b.pickup_at))), own = await ownBusy(admin, code, Math.min(...at) - HOUR, Math.max(...at) + HOUR);
  const found = await fits(admin, code, asked.map((b) => String(b.pickup_at)), own), by = new Map(asked.map((b, i) => [b.id, found[i]]));
  return list.map((b) => { const f = by.get(b.id); return f && f.free !== null && !own?.some((o) => o.id === b.id) ? { ...b, auto: f.free ? "free" : "busy" } : b; });
}
