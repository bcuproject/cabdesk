// Phone alerts for the driver app (web push). Needs three secrets in Supabase (Edge Functions > Secrets):
// VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (e.g. "mailto:office@yourfirm.co.uk").
// Without them nothing is pushed and the app still shows offers whenever it's open.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
export const VAPID_PUBLIC = env("VAPID_PUBLIC_KEY");
const ready = !!(VAPID_PUBLIC && env("VAPID_PRIVATE_KEY"));
// Loaded only once the keys are set, so the other functions never depend on it before then.
let lib: typeof import("npm:web-push@3.6.7").default | null = null;
async function webpush() {
  if (!lib) {
    lib = (await import("npm:web-push@3.6.7")).default;
    lib.setVapidDetails(env("VAPID_SUBJECT") || "mailto:noreply@example.com", VAPID_PUBLIC, env("VAPID_PRIVATE_KEY"));
  }
  return lib;
}

export interface Alert { title: string; body: string; tag?: string; urgent?: boolean; ttl?: number }   // ttl: seconds it is still worth showing (15 minutes if not said)

/** Sends an alert to every phone this driver turned alerts on for. Returns how many phones it reached. */
export async function pushDriver(admin: SupabaseClient, company: string, driver: string, a: Alert): Promise<number> {
  if (!ready) return 0;
  const { data: subs } = await admin.from("driver_push").select("id,endpoint,p256dh,auth").eq("company_id", company).eq("driver_id", driver);
  if (!subs?.length) return 0;
  const wp = await webpush();
  let n = 0;
  for (const s of subs ?? []) {
    try {
      await wp.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(a),
        { TTL: a.ttl ?? 900, urgency: a.urgent ? "high" : "normal" });
      n++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await admin.from("driver_push").delete().eq("id", s.id).eq("company_id", company);  // phone unsubscribed
      else console.error("push failed", code, (e as Error).message);
    }
  }
  return n;
}

/** A TaxiCode driver's own alerts (migration 069: their own bookings, documents, favourites): every phone they turned
 *  alerts on for, as TaxiCode or for a firm that added them through it. Returns how many phones it reached. */
export async function pushTaxicode(admin: SupabaseClient, code: string, a: Alert): Promise<number> {
  if (!ready) return 0;
  const { data: subs } = await admin.rpc("taxicode_push_targets", { p_code: code });
  if (!subs?.length) return 0;
  const wp = await webpush();
  let n = 0;
  for (const s of subs as { endpoint: string; p256dh: string; auth: string }[]) {
    try {
      await wp.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(a),
        { TTL: 900, urgency: a.urgent ? "high" : "normal" });
      n++;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {   // phone unsubscribed: forget it everywhere it was kept for this driver
        await admin.from("taxicode_push").delete().eq("endpoint", s.endpoint).eq("code", code);
      } else console.error("push failed", status, (e as Error).message);
    }
  }
  return n;
}

/** Which of these drivers have the app. */
export async function appDrivers(admin: SupabaseClient, company: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { data } = await admin.from("driver_app_keys").select("driver_id").eq("company_id", company).in("driver_id", ids);
  return new Set((data ?? []).map((r: { driver_id: string }) => r.driver_id));
}
