// AI phone calls on the office PC (TaxiDesk for Windows, desktop/): when a customer calls the firm's backup WhatsApp
// number, the PC answers after letting the office ring first, and sends each thing the caller says here (relay
// function). Fish Audio turns it into words (voice.ts), the WhatsApp message reader (reader.ts) works out the booking,
// and Fish Audio speaks the answer back. Every query stays pinned to the firm the PC belongs to.
// Switched on per firm: settings.pc_calls (Settings > WhatsApp desktop backup), with the reader on (read_messages).
// Needs FISH_AUDIO_API_KEY and ANTHROPIC_API_KEY. Optional FISH_TTS_MODEL (default s3-pro, $15 per million characters: a few pence a call).
const env = (k: string) => Deno.env.get(k) ?? "";
export const canSpeak = () => env("FISH_AUDIO_API_KEY") !== "";
export const MAX_CALL_S = 8 * 60;      // the PC hangs up after this long
export const DEFAULT_RING_S = 10;     // the office gets this long to pick up first

export interface CallSettings { on: boolean; ring_s: number; voice: string; greeting: string }

/** The firm's call settings, tidied. */
export function callSettings(st: Record<string, unknown> | null | undefined, firmName: string): CallSettings {
  const s = st ?? {};
  const ring = Number(s.pc_call_ring_s);
  const voice = typeof s.call_voice === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(s.call_voice.trim()) ? s.call_voice.trim() : "";
  const greeting = typeof s.pc_call_greeting === "string" && s.pc_call_greeting.trim() ? s.pc_call_greeting.trim().slice(0, 300)
    : `Hello, thanks for calling ${firmName}. Where would you like picking up from, where are you going, and when?`;
  return { on: s.pc_calls === true && s.read_messages === true, ring_s: Number.isFinite(ring) ? Math.max(0, Math.min(60, Math.round(ring))) : DEFAULT_RING_S, voice, greeting };
}

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/gu;
/** A WhatsApp-style reply made fit to read aloud: no emoji, links, stars or arrows; one line per sentence. */
export function speakable(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, "")
    .replace(EMOJI, "")
    .replace(/\s*(→|->)\s*/g, " to ")
    .replace(/[*_~`]/g, "")
    .replace(/£(\d+)\.00\b/g, "£$1")
    .split(/\n+/).map((l) => l.trim()).filter(Boolean)
    .map((l) => /[.!?:,]$/.test(l) ? l : `${l}.`)
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,!?])/g, "$1")
    .replace(/([.!?])\.+/g, "$1")
    .trim()
    .slice(0, 900);
}

/** Speech from Fish Audio as base64 MP3, or "" if it couldn't be made (not set up, or an error). */
export async function speak(text: string, voice = "", f: typeof fetch = fetch): Promise<string> {
  const words = text.trim().slice(0, 900);
  if (!canSpeak() || !words) return "";
  try {
    const r = await f("https://api.fish.audio/v1/tts", {
      method: "POST",
      headers: { Authorization: `Bearer ${env("FISH_AUDIO_API_KEY")}`, "Content-Type": "application/json", model: env("FISH_TTS_MODEL") || "s3-pro" },
      body: JSON.stringify({ text: words, format: "mp3", mp3_bitrate: 64, latency: "balanced", normalize: true, language: "en", ...(voice ? { reference_id: voice } : {}) }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) { console.error("speak:", r.status, (await r.text()).slice(0, 300)); return ""; }
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > 4 * 1024 * 1024) return "";
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  } catch (e) {
    console.error("speak:", e);
    return "";
  }
}

/** What the AI says when the reader had nothing to say (it didn't hear, or it was just "hello"). */
/** misses: how many times in a row before this nothing was heard. */
export function fallback(heard: string, misses: number): string {
  if (!heard) return misses >= 2 ? "Sorry, the line's not clear. I'll pass your number to the office and someone will call you back. Goodbye." : "Sorry, I didn't catch that. Could you say it again?";
  return "Where would you like picking up from, where are you going, and what time do you need the cab?";
}

/** The reader's reply kinds that finish the call: the request is made, so say goodbye and hang up. */
export const FINISHED = new Set(["reader.request", "reader.note", "reader.change"]);
export const GOODBYE = "We'll send you the details on WhatsApp as well. Thanks for calling, goodbye.";
