// Live translation on a call between a driver's app and their passenger's page (111, web/call-translate.js). Each side listens through its own OpenAI
// session, straight from its own browser: this only hands out the one-minute pass that starts one. No sound and no words come here.
// Needs the OPENAI_API_KEY secret, and the driver in call_translate_drivers. Without either, the voice pass has no `translate` and neither side sees a button.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { LiveError, openPass, SPEAKS } from "./live_translate.ts";
import { callPass } from "./radio.ts";

const ready = () => (Deno.env.get("OPENAI_API_KEY") ?? "").trim() !== "";

/** The pass for the voice, and the languages the call can be translated into, if it can be. Anything wrong here leaves an ordinary call. */
export async function callVoice(admin: SupabaseClient, call: string, who: "driver" | "passenger") {
  const voice = await callPass(call, who);
  if (!ready() || !("token" in voice)) return voice;
  const { data, error } = await admin.rpc("call_translate_on", { p_call: call });
  if (error) console.error("call_translate_on:", error.code);
  return data === true ? { ...voice, translate: [...SPEAKS] } : voice;
}

const NO: Record<string, string> = { off: "Translation isn't switched on for this call.", ended: "This call has ended.", many: "That's the most this call can be translated for now." };
/** A pass to hear the other person in `to`. driver: whose call it must be, when it's the driver asking. Null: no such call. */
export async function translatePass(admin: SupabaseClient, call: string, to: string, driver?: { company_id: string; driver_id: string }): Promise<{ pass: string } | null> {
  if (!SPEAKS.has(to)) throw new LiveError("Calls can't be translated into that language yet.");
  if (!ready()) throw new LiveError(NO.off);
  const { data, error } = await admin.rpc("call_translate_take", { p_call: call, p_company: driver?.company_id ?? null, p_driver: driver?.driver_id ?? null });
  if (error) throw error;
  if (!data) return null;
  if (data !== "ok") throw new LiveError(NO[data] ?? NO.off);
  return await openPass(to);
}
