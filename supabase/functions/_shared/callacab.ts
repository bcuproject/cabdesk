// callacab (migration 077): a customer texts CALLACAB to the firm and gets a private link to web/callacab.html, which asks
// where they are and lists the firm's nearest free drivers to ring directly. Used by whatsapp (Meta line) and relay (the
// office PC's WhatsApp), so it works the same on both. From blackcabunite's callacab, but only this firm's drivers, only
// ones who agreed in their app, and nothing is booked. The database checks all of that (callacab_link, callacab_near).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

/** Only the command itself. "Call me a cab" or "I need a cab" is someone booking, so the booking reader gets those. */
export function isCallACab(text: unknown): boolean {
  if (typeof text !== "string" || text.length > 80) return false;
  const s = text.toLowerCase().replace(/[-_.!?,*"]+/g, " ").replace(/\s+/g, " ").trim();
  return /^(?:please )?(?:(?:can|could) i )?call ?(?:an? ?)?(?:cab|taxi|driver)(?: please)?$/.test(s);
}

export const callacabWords = (firm: string) =>
  `🚕 Ring a ${firm} driver near you. Open this link, share where you are and you'll see the nearest free drivers and can call one. You agree the ride with the driver; no booking is made here. The link works for an hour.`;

/** The customer's link, or null: not the command, the firm hasn't switched callacab on, or no site address is set. */
export async function callacabUrl(db: SupabaseClient, company: string, from: string, text: unknown): Promise<string | null> {
  const site = (Deno.env.get("SITE_URL") ?? "").replace(/\/$/, "");
  if (!site || !isCallACab(text)) return null;
  const { data, error } = await db.rpc("callacab_link", { p_company: company, p_wa: from });
  if (error) { console.error("callacab:", error.message); return null; }
  return data ? `${site}/callacab.html?k=${data}` : null;
}

/** Tells the driver's open app to look now (078): a ring starting or stopping. The channel's name is the driver's own secret
 *  (driver_callacab.ring_topic) and nothing about the call is sent. If it fails, the app still finds the call at its next check. */
export async function nudgeDriver(topic: unknown): Promise<void> {
  if (!topic) return;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  try {
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/realtime/v1/api/broadcast`, { method: "POST", signal: AbortSignal.timeout(4000),
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ topic: `ring-${topic}`, event: "look", payload: {}, private: false }] }) });
    if (!r.ok) console.error("ring nudge failed", r.status, (await r.text()).slice(0, 200)); else await r.body?.cancel();
  } catch (e) { console.error("ring nudge failed", (e as Error).message); }
}
