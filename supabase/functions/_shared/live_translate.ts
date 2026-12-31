// OpenAI's live translator (gpt-realtime-translate): for calls (call_translate.ts), and next to the cab's own on web/translate-test.html,
// which is for platform admins only. The real key (OPENAI_API_KEY function secret) stays here: the page gets a pass that lasts a
// minute, is for one session, and can only be used for this model. $0.034 a minute of sound (Dec 2026).
// One session translates into one language. It understands 70+ languages but only speaks these 13.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { canTranslate, MAX_TALK_BYTES, translateTalk } from "./translate.ts";

export class LiveError extends Error {}
export const SPEAKS = new Set(["en", "es", "pt", "fr", "ja", "ru", "zh", "de", "ko", "hi", "id", "vi", "it"]);

async function mustAdmin(user: SupabaseClient) {
  const { data } = await user.rpc("is_platform_admin");
  if (data !== true) throw new LiveError("This test is only for TaxiDesk platform admins.");
}

/** A one-minute pass for one live session into `to` ("en", "fr"...). */
export async function livePass(user: SupabaseClient, to: string): Promise<{ pass: string }> {
  await mustAdmin(user);
  return await openPass(to, true);
}

/** words: what was said is written down for the page as well, which costs more. A call doesn't ask for it. */
export async function openPass(to: string, words = false): Promise<{ pass: string }> {
  const key = (Deno.env.get("OPENAI_API_KEY") ?? "").trim();
  if (!key) throw new LiveError("The OPENAI_API_KEY secret isn't set in Supabase yet.");
  if (!SPEAKS.has(to)) throw new LiveError("OpenAI's translator can't speak that language.");
  const r = await fetch("https://api.openai.com/v1/realtime/translations/client_secrets", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ expires_after: { anchor: "created_at", seconds: 60 }, session: { model: "gpt-realtime-translate",
      audio: { input: { ...(words ? { transcription: { model: "gpt-realtime-whisper" } } : {}), noise_reduction: { type: "far_field" } }, output: { language: to } } } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.value) {
    console.error("live pass:", r.status, j.error?.code ?? j.error?.type ?? "");
    throw new LiveError(r.status === 429 ? "OpenAI says the account is out of credit or too busy." : `OpenAI didn't accept that (${r.status}).`);
  }
  return { pass: j.value };
}

/** The cab's own translator on the same words, for the other half of the test page. */
export async function compareTalk(user: SupabaseClient, p: Record<string, unknown>) {
  await mustAdmin(user);
  const to = String(p.to ?? ""), b64 = String(p.audio ?? "");
  if (!canTranslate()) throw new LiveError("The translator isn't set up yet.");
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(to) || !b64 || b64.length > MAX_TALK_BYTES * 1.4) throw new LiveError("Say it in shorter bits.");
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); } catch { throw new LiveError("The recording didn't come through."); }
  return await translateTalk(bytes, String(p.mime ?? "audio/webm").slice(0, 60), to);
}
