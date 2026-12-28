// "Passenger didn't show" only counts from the pickup. The app hides the button anywhere else (web/driver-arrive.js); this is the check that decides.
// Where the phone is comes with the tap. An app from before this sends nothing, so then it's the last place the driver shared, if that's recent.
// A driver whose phone is wrong isn't stuck: the office can mark the no-show itself (mark_no_show), which has no such check.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { postcodeOf, postcodesIo } from "./fare.ts";
import { metres } from "./places.ts";

export const NEAR = 400;            // metres in a straight line, the same as for Arrived: wide enough for a station, a hospital or a big car park
const ROUGH = 300;                  // how much of a rough position's own error is allowed for, at most
const FRESH = 5 * 60000;            // for the last place shared
export type Fix = { lat: number; lng: number; acc?: number };
const num = (v: unknown) => (typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN);

/** The place sent with a tap, or null */
export function fixOf(p: Record<string, unknown>): Fix | null {
  const lat = num(p.lat), lng = num(p.lng), acc = num(p.acc);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng, acc: acc > 0 ? acc : 0 } : null;
}
/** Why not, in words for the driver, or null if it's fine. pin: the pickup; null if it has no place on the map, so nobody can check. */
export function noShowWrong(pin: Fix | null, at: Fix | null): string | null {
  if (!pin) return null;
  if (!at) return "TaxiDesk can't see where you are, so it can't mark a no-show. Turn location on, or ask the office to mark it.";
  if (metres(at.lat, at.lng, pin.lat, pin.lng) - Math.min(at.acc ?? 0, ROUGH) <= NEAR) return null;
  return "You can only mark a no-show at the pickup. If you're there and your phone is wrong, ask the office to mark it.";
}
/** Checks a job. cab: the booking_cabs id, already known to be this driver's. */
export async function noShowCheck(admin: SupabaseClient, cab: string, driver: string, p: Record<string, unknown>): Promise<string | null> {
  const { data, error } = await admin.from("booking_cabs").select("bookings(pickup, pickup_lat, pickup_lng)").eq("id", cab).eq("driver_id", driver).maybeSingle();
  if (error) throw error;
  const b = data?.bookings as unknown as { pickup: string; pickup_lat: number | null; pickup_lng: number | null } | null; if (!b) return null;   // not theirs: the step itself says so
  const pin = b.pickup_lat != null && b.pickup_lng != null ? { lat: b.pickup_lat, lng: b.pickup_lng } : postcodeOf(b.pickup) ? await postcodesIo(postcodeOf(b.pickup)) : null;
  let at = fixOf(p);
  if (!at && pin) {
    const { data: d } = await admin.from("drivers").select("live_lat, live_lng, live_at").eq("id", driver).maybeSingle();
    if (d?.live_lat != null && d.live_at && Date.now() - +new Date(d.live_at) < FRESH) at = { lat: d.live_lat, lng: d.live_lng };
  }
  return noShowWrong(pin, at);
}
