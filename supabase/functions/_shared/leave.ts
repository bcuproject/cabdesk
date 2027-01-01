// "Time to set off" (113): before a job booked ahead, the driver is told 30 minutes before the pickup, or earlier when the drive there from where they are
// takes longer. The 5-minute check calls setOff(). The drive is TomTom's, in the traffic now; without it, a rough one from the straight line.
// No position, or no place for the pickup: 30 minutes before. A linked system's job (089) is asked for with its secret line, used once, and never kept or logged.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { postcodeOf, postcodesIo } from "./fare.ts";
import { metres } from "./places.ts";
import { pushDriver, pushTaxicode } from "./push.ts";
import { hhmm } from "./reminders.ts";
import { trafficRoute } from "./traffic.ts";

const GD = "https://ylvvifxxhmabmxsvpsea.supabase.co/functions/v1/driver-line";   // as in web/driver-line.js
export const LEAST = 30, SPARE = 10, EVERY = 5;   // minutes: told at least this long before; added to the drive; between two checks
const MIN = 60000;
interface Spot { lat: number; lng: number }
export interface Job { kind: "firm" | "line"; id: string; company_id: string; driver_id: string; code: string | null; line: string | null; pickup_at: string; pickup: string | null; vip: boolean;
  ref: string | null; firm: string; pickup_lat: number | null; pickup_lng: number | null; lat: number | null; lng: number | null }

/** Minutes of driving, roughly: slow in town, faster on a long way */
export const rough = (a: Spot, b: Spot) => { const km = metres(a.lat, a.lng, b.lat, b.lng) / 1000; return Math.ceil(km <= 15 ? km * 3 : 45 + (km - 15) * 1.2); };
/** How many minutes before the pickup to tell them */
export const lead = (drive: number | null) => Math.max(LEAST, drive == null ? 0 : drive + SPARE);
/** Tell them now, or when to look again: half way to when it would be, as they may drive off somewhere meanwhile. A few checks for each job, not one every 5 minutes. */
export function plan(pickupAt: string, drive: number | null, now = Date.now()): { tell: boolean; next: string } {
  const gap = (Date.parse(pickupAt) - now) / MIN - lead(drive);
  return { tell: gap < EVERY, next: new Date(now + Math.max(EVERY - 1, gap / 2) * MIN).toISOString() };   // less than a check away: now, rather than late
}
/** The words of the alert. Where it is isn't said for a VIP job, or a linked system's. */
export function leaveText(j: Pick<Job, "pickup_at" | "pickup" | "vip">, drive: number | null, now = Date.now()) {
  const left = Math.max(1, Math.round((Date.parse(j.pickup_at) - now) / MIN)), far = drive != null && drive + SPARE > LEAST;
  return { title: far ? `Time to set off: job at ${hhmm(j.pickup_at)}` : `Job in ${left} minutes, at ${hhmm(j.pickup_at)}`,
    body: [drive == null ? "" : `About ${drive} min drive`, j.vip ? "" : j.pickup ?? ""].filter(Boolean).join("\n") || "Tap to see it." };
}

async function asked(line: string) {
  const r = await fetch(GD, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ line, action: "look" }), signal: AbortSignal.timeout(5000) });
  if (!r.ok) { await r.body?.cancel(); return null; }
  return (await r.json()).job ?? null;
}

async function one(admin: SupabaseClient, j: Job): Promise<boolean> {
  let at: Spot | null = j.pickup_lat != null && j.pickup_lng != null ? { lat: j.pickup_lat, lng: j.pickup_lng } : null, pickupAt = j.pickup_at;
  const set = async (drive: number | null, next: string, tell: boolean) => {
    const { data, error } = await admin.rpc("leave_set", { p_kind: j.kind, p_id: j.id, p_company: j.company_id, p_driver: j.driver_id, p_pickup: pickupAt, p_drive: drive, p_next: next, p_tell: tell });
    if (error) throw error; return data === true;
  };
  if (j.kind === "line") {
    const job = await asked(j.line!);
    if (!job?.pickup_at || job.status !== "allocated" || job.on_way === true) return false;   // no answer: again in 5 minutes. Otherwise they've set off, or it's over
    // they said they were starting, long before it was due (089): nothing to remind them of
    if (Date.parse(job.pickup_at) - Date.parse(j.pickup_at) > 5 * MIN) { await set(null, new Date(Date.parse(job.pickup_at)).toISOString(), false); return false; }
    pickupAt = job.pickup_at; if (job.pickup_lat != null && job.pickup_lng != null) at = { lat: job.pickup_lat, lng: job.pickup_lng };
  } else if (!at && j.pickup) { const pc = postcodeOf(j.pickup); at = pc ? await postcodesIo(pc) : null; }
  if (Date.parse(pickupAt) <= Date.now()) return false;
  let drive: number | null = null;
  if (at && j.lat != null && j.lng != null) {
    const r = await trafficRoute(`leave:${j.driver_id}`, [[j.lng, j.lat], [at.lng, at.lat]]);
    drive = r ? Math.ceil(r.duration / 60) : rough({ lat: j.lat, lng: j.lng }, at);
  }
  const { tell, next } = plan(pickupAt, drive);
  if (!await set(drive, next, tell)) return false;
  const a = { ...leaveText({ ...j, pickup_at: pickupAt }, drive), tag: `remind-${j.id}`, urgent: true };
  if (j.kind === "firm") await pushDriver(admin, j.company_id, j.driver_id, a); else if (j.code) await pushTaxicode(admin, j.code, a);
  return true;
}

export async function setOff(admin: SupabaseClient): Promise<{ due: number; told: number }> {
  const { data, error } = await admin.rpc("leave_due");
  if (error) throw error;
  const jobs = (data ?? []) as Job[]; let told = 0;
  for (let i = 0; i < jobs.length; i += 5) {   // one that fails doesn't stop the others. Only the name of what went wrong: a line is a secret
    const done = await Promise.all(jobs.slice(i, i + 5).map((j) => one(admin, j).catch((e) => (console.error("set off:", j.id, (e as Error)?.name, (e as { code?: string })?.code ?? ""), false))));
    told += done.filter(Boolean).length;
  }
  return { due: told, told };
}
