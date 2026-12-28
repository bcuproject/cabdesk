// Phone alerts for the driver app (web push). The server makes its own pair of keys the first time and keeps it in the
// database vault (079), so there is nothing to enter. VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in Supabase's secrets are used
// instead if both are set. Without either (before 079) nothing is pushed and the app still shows offers whenever it's open.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
interface Keys { public: string; private: string }
type WebPush = typeof import("npm:web-push@3.6.7").default;
// Loaded only when it's needed: most calls to the server functions never send an alert.
const load = async (): Promise<WebPush> => (await import("npm:web-push@3.6.7")).default;

let kept: Keys | null = null;
async function pushKeys(admin: SupabaseClient): Promise<Keys | null> {
  if (kept) return kept;
  if (env("VAPID_PUBLIC_KEY") && env("VAPID_PRIVATE_KEY")) return kept = { public: env("VAPID_PUBLIC_KEY"), private: env("VAPID_PRIVATE_KEY") };
  const { data, error } = await admin.rpc("push_keys");
  if (error) { console.error("push keys:", error.message); return null; }
  if (data) return kept = data as Keys;
  const k = (await load()).generateVAPIDKeys();
  const r = await admin.rpc("push_keys_keep", { p_public: k.publicKey, p_private: k.privateKey });
  if (r.error) { console.error("push keys:", r.error.message); return null; }
  return kept = (r.data as Keys | null) ?? null;
}
/** The public half, which a driver's browser needs to turn alerts on. Null when alerts can't be sent. */
export const pushKey = async (admin: SupabaseClient): Promise<string | null> => (await pushKeys(admin).catch((e) => { console.error("push keys:", e?.message); return null; }))?.public ?? null;

let lib: WebPush | null = null;
async function webpush(admin: SupabaseClient): Promise<WebPush | null> {
  if (lib) return lib;
  const k = await pushKeys(admin); if (!k) return null;
  const w = await load(), site = env("SITE_URL");
  w.setVapidDetails(env("VAPID_SUBJECT") || (site.startsWith("https://") ? site : "mailto:noreply@example.com"), k.public, k.private);
  return lib = w;
}

export interface Alert { title: string; body: string; tag?: string; urgent?: boolean; ttl?: number; offer?: boolean; job?: boolean }   // offer: a job to answer, so the alert gets its buttons on the device (driver-sw.js); job: a job that's theirs now, so it sounds more than once; ttl: seconds it is still worth showing (15 minutes if not said)

/** Sends an alert to every phone this driver turned alerts on for. Returns how many phones it reached. */
export async function pushDriver(admin: SupabaseClient, company: string, driver: string, a: Alert): Promise<number> {
  const { data: subs } = await admin.from("driver_push").select("id,endpoint,p256dh,auth").eq("company_id", company).eq("driver_id", driver);
  if (!subs?.length) return 0;
  const wp = await webpush(admin); if (!wp) return 0;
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
  const { data: subs } = await admin.rpc("taxicode_push_targets", { p_code: code });
  if (!subs?.length) return 0;
  const wp = await webpush(admin); if (!wp) return 0;
  let n = 0;
  for (const s of subs as { endpoint: string; p256dh: string; auth: string }[]) {
    try {
      await wp.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(a),
        { TTL: a.ttl ?? 900, urgency: a.urgent ? "high" : "normal" });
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
